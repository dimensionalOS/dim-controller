//! The recorder and its zenoh side (routes in api.rs). A start names its keys, or leaves them out: then it records the
//! whole bus (`dimos/**`) as it comes, every topic but the ones unticked in the recorder panel (the `lv.record.topics`
//! setting), so topics that appear later are in too; with `lv.record.options.recordNew` off, only the topics on the bus at
//! the start (liveliness tokens and a short listen, as Desktop's /gateways/desktop/topics does). Dimos runs that start later bring
//! their log dirs (Desktop's /gateways/dimos/active). A stop first waits for the files the recording asked for (asks.rs).
//! Only while a recording runs does this process subscribe, so an idle recorder costs no bandwidth;
//! the stream meter (`GET api/recorder/streams`, each key's bytes/s) listens to everything only while someone asks.
//! The recorder's options (format, compression, folder, logs, per-stream max rates) are the `lv.record.options`
//! setting (`Options`), so they survive a restart and every page shows the same ones.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{Path, State as Extract};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Mutex as AsyncMutex;

use crate::asks::{self, Asks};
use crate::image::ImageFormat;
use crate::logs::LogTailer;
use crate::record::{self, Compression, Recorder};
use crate::run_domain::{self, RunDomain};
use crate::settings::Settings as Store;

/// The setting key the recorder's options live under.
pub const OPTIONS_KEY: &str = "lv.record.options";

#[derive(Clone, Copy, Serialize, Deserialize, Debug, Default)]
pub struct Settings {
    pub compression: Compression,
    pub image_format: ImageFormat,
}

/// The recorder's options, read leniently from `lv.record.options`: a field that's missing or not understood takes
/// its default rather than throwing the rest away.
#[derive(Clone, Serialize, Debug, PartialEq)]
pub struct Options {
    /// topics that appear mid-recording join it
    #[serde(rename = "recordNew")]
    pub record_new: bool,
    pub compression: Compression,
    pub image_format: ImageFormat,
    /// "" = the default folder (Desktop's shared recordings folder)
    pub directory: String,
    /// the running dimos's jsonl logs go in too
    pub logs: bool,
    /// key → at most this many messages per second (the rest are skipped); absent or 0 = every message
    pub rates: BTreeMap<String, f64>,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            record_new: true,
            compression: Compression::None,
            image_format: ImageFormat::Raw,
            directory: String::new(),
            logs: true,
            rates: BTreeMap::new(),
        }
    }
}

impl Options {
    pub fn from_value(value: &Value) -> Options {
        let defaults = Options::default();
        fn parse<T: serde::de::DeserializeOwned>(value: &Value, field: &str) -> Option<T> {
            serde_json::from_value(value[field].clone()).ok()
        }
        Options {
            record_new: value["recordNew"].as_bool().unwrap_or(defaults.record_new),
            compression: parse(value, "compression").unwrap_or(defaults.compression),
            image_format: parse(value, "image_format").unwrap_or(defaults.image_format),
            directory: value["directory"]
                .as_str()
                .map(|directory| directory.trim().to_string())
                .unwrap_or_default(),
            logs: value["logs"].as_bool().unwrap_or(defaults.logs),
            rates: value["rates"]
                .as_object()
                .map(|rates| {
                    rates
                        .iter()
                        .filter_map(|(key, hz)| Some((key.clone(), hz.as_f64()?)))
                        .filter(|(_, hz)| hz.is_finite() && *hz > 0.0)
                        .collect()
                })
                .unwrap_or_default(),
        }
    }

    pub fn load(store: &Store) -> Options {
        store.read(OPTIONS_KEY, Options::from_value)
    }
}

/// The most messages per second `key` is recorded at (None = every message).
/// Every dimos topic: what a recording takes in unless it's given keys.
const BUS: &str = "dimos/**";
/// dimos's named locations (dimos/mapping/relocalization): the whole list, which its module sends only on a change or
/// when asked, so every recording takes it in and asks for it at the start (a recording is a premap with its locations)
const NAMED_LOCATIONS_KEY: &str = "dimos/named_locations/visualization_msgs.InteractiveMarkerUpdate";
pub const NAMED_LOCATIONS_REQUEST_KEY: &str = "dimos/named_locations_request/std_msgs.String";

/// Whether the recorder panel has `key`'s topic unticked (lv.record.topics; default ticked).
fn unticked(store: &Store, key: &str) -> bool {
    store.read("lv.record.topics", |topics| topics[key].as_bool() == Some(false))
}

fn max_rate(store: &Store, key: &str) -> Option<f64> {
    store.read(OPTIONS_KEY, |options| {
        options["rates"][key]
            .as_f64()
            .filter(|hz| hz.is_finite() && *hz > 0.0)
    })
}

/// Keeps a stream to `max_hz` on average: each message let through books the next slot 1/max_hz later (with a fifth
/// of that as slack, so a 10 Hz source kept to 10 Hz loses nothing to jitter); a long gap starts the schedule over.
#[derive(Default)]
pub struct Throttle {
    next_ns: AtomicU64,
}

impl Throttle {
    pub fn admit(&self, now_ns: u64, max_hz: Option<f64>) -> bool {
        let Some(hz) = max_hz else {
            return true;
        };
        let gap = (1e9 / hz) as u64;
        let next = self.next_ns.load(Ordering::Relaxed);
        if now_ns.saturating_add(gap / 5) < next {
            return false;
        }
        let booked = if now_ns.saturating_sub(next) > gap {
            now_ns + gap
        } else {
            next + gap
        };
        self.next_ns.store(booked, Ordering::Relaxed);
        true
    }
}

/// Each key's traffic on the bus, measured while someone looks (the recorder popover): bytes and messages per second.
struct Meter {
    subscriber: zenoh::pubsub::Subscriber<()>,
    /// key → (bytes, messages) since the last tick
    counts: Arc<Mutex<HashMap<String, (u64, u64)>>>,
    /// key → (bytes/s, messages/s), smoothed
    rates: Arc<Mutex<HashMap<String, (f64, f64)>>>,
    asked: Arc<Mutex<Instant>>,
    started: Instant,
}

/// The loopback interface dimos's sessions scout on (dimos/protocol/service/zenohservice.py's LOOPBACK_INTERFACE).
const LOOPBACK_INTERFACE: &str = if cfg!(target_os = "macos") { "lo0" } else { "lo" };

/// A meter nobody asked for in this long stops listening.
const METER_IDLE: Duration = Duration::from_secs(15);

struct Active {
    recorder: Arc<Recorder>,
    subscribers: Vec<zenoh::pubsub::Subscriber<()>>,
    /// the keys subscribed to (the whole bus is `dimos/**`)
    keys: BTreeSet<String>,
    /// the keys with a message recorded
    seen: Arc<Mutex<BTreeSet<String>>>,
    logs: LogTailer,
    /// asks for the meshes and the sim world the recorded announcements name (asks.rs)
    asks: Arc<Asks>,    /// device GPS fixes recorded (their header seq)
    gps_fixes: AtomicU64,
}

/// Where dimos's jsonl logs are: run log dirs, and logs roots holding one dir per run (logs.rs).
#[derive(Deserialize, Default, Debug)]
pub struct LogDirs {
    #[serde(default)]
    pub log_dirs: Vec<String>,
    #[serde(default)]
    pub log_roots: Vec<String>,
}

impl LogDirs {
    fn paths(list: &[String]) -> Vec<PathBuf> {
        list.iter()
            .map(|dir| dir.trim())
            .filter(|dir| !dir.is_empty())
            .map(PathBuf::from)
            .collect()
    }

    fn watch(&self, tailer: &LogTailer) {
        tailer.watch(&Self::paths(&self.log_dirs), &Self::paths(&self.log_roots));
    }
}

pub struct State {
    /// the default folder (Desktop's shared one); `Options::directory` overrides it
    record_dir: PathBuf,
    /// the app's settings, where `Options` live (shared with api.rs)
    pub settings: Arc<Store>,
    zenoh_connect: String,
    /// also find the local dimos on loopback (the server always; tests with their own endpoint don't)
    scout_loopback: bool,
    session: AsyncMutex<Option<zenoh::Session>>,
    active: AsyncMutex<Option<Active>>,
    meter: AsyncMutex<Option<Meter>>,
    /// a hosted run's domain (run_domain.rs): keys come and go in `dimos/` form, the bus has them in it
    pub domain: RunDomain,
}

/// The keys plus the answer streams their announcements bring (a recorded /robot_description records /file_info too),
/// wildcards first.
fn with_answers(keys: Vec<String>) -> Vec<String> {
    let answers: Vec<String> = keys.iter().flat_map(|key| asks::answer_keys(key)).collect();
    let mut all: Vec<String> = keys.into_iter().chain(answers).collect();
    // wildcards first, so the exact keys they take in aren't subscribed twice
    all.sort_by_key(|key| !key.contains('*'));
    all
}

/// Whether a subscription already made (a wildcard such as an announcement's) takes in `key`'s messages.
fn covered(subscribed: &BTreeSet<String>, key: &str) -> bool {
    let Ok(key) = zenoh::key_expr::keyexpr::new(key) else {
        return false;
    };
    subscribed.iter().any(|each| {
        each != key.as_str() && zenoh::key_expr::keyexpr::new(each.as_str()).is_ok_and(|each| each.includes(key))
    })
}

/// `dimos/<topic>/<pkg.Type>` (or a run domain's `dimos-domains/<d>/<topic>/<pkg.Type>`) → ("/<topic>", "pkg.Type");
/// anything else is not a dimos channel.
pub fn split_key(key: &str) -> Option<(String, String)> {
    let key = &run_domain::plain(key);
    let rest = key.strip_prefix("dimos/")?;
    let (topic, msg_type) = rest.rsplit_once('/')?;
    let (package, name) = msg_type.split_once('.')?;
    if topic.is_empty() || package.is_empty() || name.is_empty() || key.contains('*') {
        return None;
    }
    Some((format!("/{topic}"), msg_type.to_string()))
}

impl State {
    /// With settings of its own that aren't saved (tests); the app uses `with_settings`.
    /// The tests': an endpoint given is the only link (no loopback scouting, so a dimos running here stays out of them).
    pub fn new(record_dir: PathBuf, zenoh_connect: String) -> Self {
        Self { scout_loopback: false, ..Self::with_settings(record_dir, zenoh_connect, Arc::new(Store::load(None))) }
    }

    pub fn with_settings(record_dir: PathBuf, zenoh_connect: String, settings: Arc<Store>) -> Self {
        State {
            record_dir,
            settings,
            zenoh_connect,
            scout_loopback: true,
            session: AsyncMutex::new(None),
            active: AsyncMutex::new(None),
            meter: AsyncMutex::new(None),
            domain: RunDomain::default(),
        }
    }

    pub fn options(&self) -> Options {
        Options::load(&self.settings)
    }

    /// Where the next recording goes: the chosen folder, else the default.
    pub fn directory(&self) -> PathBuf {
        let chosen = self.options().directory;
        if chosen.is_empty() {
            self.record_dir.clone()
        } else {
            PathBuf::from(chosen)
        }
    }

    /// The run domain the bus's dimos streams are in now ("" = none: run_domain.rs).
    pub async fn run_domain(&self) -> anyhow::Result<String> {
        let session = self.session().await?;
        let desktop = crate::dimos_app::field(|app| app.desktop_url.as_ref()).unwrap_or_default();
        Ok(self.domain.get(&session, &desktop).await)
    }

    pub async fn session(&self) -> anyhow::Result<zenoh::Session> {
        let mut session = self.session.lock().await;
        if let Some(open) = session.as_ref() {
            return Ok(open.clone());
        }
        let mut config = zenoh::Config::default();
        // the local dimos, the way its own sessions find each other: scouting and links on loopback only. zenoh's
        // default scouts every interface and meshes with any peer on the LAN or tailnet, whose queryables and
        // link resets then take this session's RPC queries (dimos/rpc/...) with them
        // (a local peer that meshes wider would otherwise gossip its remote peers here to be dialed)
        let mut settings: Vec<(&str, String)> = vec![
            ("listen/endpoints", r#"["tcp/127.0.0.1:0"]"#.into()),
            ("scouting/multicast/interface", serde_json::to_string(LOOPBACK_INTERFACE)?),
            ("scouting/gossip/autoconnect", r#"{ router: [], peer: [] }"#.into()),
        ];
        if !self.zenoh_connect.is_empty() {
            // Desktop's endpoint (on a robot, its own zenoh) as well, not instead: the run's workers find each other on
            // loopback and peers don't route for peers, so a session on the endpoint alone hears only what's published
            // through it (on the M20 GOS: the dog's topics, none of the run's own, e.g. /named_locations, the maps, the cameras)
            settings.push(("connect/endpoints", serde_json::to_string(&[&self.zenoh_connect])?));
            if !self.scout_loopback {
                settings.push(("scouting/multicast/enabled", "false".into()));
            }
        }
        for (key, value) in settings {
            config
                .insert_json5(key, &value)
                .map_err(|error| anyhow::anyhow!("zenoh config {key}: {error}"))?;
        }
        let open = zenoh::open(config)
            .await
            .map_err(|error| anyhow::anyhow!("zenoh: {error}"))?;
        *session = Some(open.clone());
        Ok(open)
    }

    /// Records `key`'s messages; a wildcard (the whole bus, an answer stream such as /file_info/**) records each under its
    /// own key, leaving out the topics unticked in the recorder (lv.record.topics). Rates are per key either way.
    async fn subscribe(
        &self,
        recorder: &Arc<Recorder>,
        asks: &Arc<Asks>,
        seen: &Arc<Mutex<BTreeSet<String>>>,
        key: &str,
    ) -> anyhow::Result<zenoh::pubsub::Subscriber<()>> {
        let wildcard = key.contains('*');
        let fixed = if wildcard {
            None
        } else {
            Some(split_key(key).ok_or_else(|| anyhow::anyhow!("not a dimos key: {key}"))?)
        };
        let (recorder, asks, seen) = (recorder.clone(), asks.clone(), seen.clone());
        let session = self.session().await?;
        let asking = (wildcard || Asks::announces(key)).then(|| asks.clone());
        let store = self.settings.clone();
        let throttles: Mutex<HashMap<String, Arc<Throttle>>> = Mutex::default();
        let subscriber = session
            .declare_subscriber(key.to_string())
            .callback(move |sample| {
                let sample_key = sample.key_expr().as_str();
                let split = if fixed.is_some() { None } else { split_key(sample_key) };
                let Some((topic, msg_type)) = fixed.as_ref().or(split.as_ref()) else {
                    return;
                };
                // the panel's choices and the status are by `dimos/` key, a run domain's too
                let page_key = run_domain::plain(sample_key);
                if wildcard && unticked(&store, &page_key) {
                    return;
                }
                let throttle = throttles.lock().unwrap().entry(sample_key.to_string()).or_default().clone();
                // the rate is read per message, so a change applies to a running recording
                if !throttle.admit(record::now_nanos(), max_rate(&store, &page_key)) {
                    recorder.skip();
                    return;
                }
                let mut seen_keys = seen.lock().unwrap();
                if !seen_keys.contains(&page_key) {
                    seen_keys.insert(page_key);
                }
                drop(seen_keys);
                let payload = sample.payload().to_bytes();
                asks.heard(sample_key, &payload);
                recorder.offer(topic, Some(msg_type), &payload)
            })
            .await
            .map_err(|error| anyhow::anyhow!("subscribe {key}: {error}"))?;
        // ask only once the subscriber that records the answer exists, or the URDF it asks for comes and goes unheard
        if let Some(asks) = asking {
            asks.ask_on(session);
        }
        Ok(subscriber)
    }

    /// Records every host's run log lines (logs.rs HOST_LOGS_KEY), each host on its own `/dimos/logs/host-<id>`.
    async fn subscribe_host_logs(&self, recorder: &Arc<Recorder>) -> anyhow::Result<zenoh::pubsub::Subscriber<()>> {
        let recorder = recorder.clone();
        self.session()
            .await?
            .declare_subscriber(crate::logs::HOST_LOGS_KEY)
            .callback(move |sample| {
                let key = sample.key_expr().as_str();
                let Some(topic) = crate::logs::host_topic(key) else {
                    return;
                };
                let host = &topic[crate::logs::LOG_TOPIC_PREFIX.len() + "host-".len()..];
                let bytes = sample.payload().to_bytes();
                for line in String::from_utf8_lossy(&bytes).lines().filter(|line| !line.trim().is_empty()) {
                    let log = crate::logs::host_line_to_log(line, host, record::now_nanos());
                    recorder.offer_encoded(&topic, crate::logs::encoded(&log));
                }
            })
            .await
            .map_err(|error| anyhow::anyhow!("subscribe {}: {error}", crate::logs::HOST_LOGS_KEY))
    }

    /// Records `keys`, or with none the whole bus but the unticked topics (lv.record.topics).
    pub async fn start(
        &self,
        keys: Option<Vec<String>>,
        name: Option<String>,
        logs: LogDirs,
    ) -> anyhow::Result<record::RecordingStatus> {
        let mut active = self.active.lock().await;
        if active.is_some() {
            anyhow::bail!("already recording");
        }
        let directory = self.directory();
        let path = record::resolve(&directory, &name.unwrap_or_else(record::default_name))?;
        let options = self.options();
        let recorder = Arc::new(Recorder::start(
            &path,
            options.compression,
            options.image_format,
        )?);
        let tailer = LogTailer::start(recorder.clone());
        logs.watch(&tailer);
        // (a start naming no keys opens no session)
        let domain = match &keys {
            Some(keys) if keys.is_empty() => String::new(),
            _ => self.run_domain().await.unwrap_or_default(),
        };
        let asks = Arc::new(Asks::in_domain(&domain));
        let mut started = Active {
            recorder: recorder.clone(),
            subscribers: Vec::new(),
            keys: BTreeSet::new(),
            seen: Arc::default(),
            logs: tailer,
            asks: asks.clone(),
            gps_fixes: AtomicU64::new(0),
        };
        let mut keys = keys.map_or_else(|| vec![BUS.to_string()], with_answers);
        // (a start naming no keys records nothing, named locations included)
        let named_locations = !keys.is_empty() && !unticked(&self.settings, NAMED_LOCATIONS_KEY);
        if named_locations {
            keys.push(NAMED_LOCATIONS_KEY.to_string());
        }
        let keys: Vec<String> = keys.iter().map(|key| run_domain::wire(key, &domain)).collect();
        for key in keys.iter().cloned() {
            if !covered(&started.keys, &key) && started.keys.insert(key.clone()) {
                match self.subscribe(&recorder, &asks, &started.seen, &key).await {
                    Ok(subscriber) => started.subscribers.push(subscriber),
                    Err(error) => {
                        asks.stop();
                        return Err(error);
                    }
                }
            }
        }
        // every host's run log (a remote host's is only on the bus), while the run's logs are recorded
        if options.logs && !keys.is_empty() {
            match self.subscribe_host_logs(&recorder).await {
                Ok(subscriber) => {
                    started.keys.insert(crate::logs::HOST_LOGS_KEY.to_string());
                    started.subscribers.push(subscriber);
                }
                Err(error) => {
                    asks.stop();
                    return Err(error);
                }
            }
        }
        if named_locations {
            let _ = self.session().await?.put(run_domain::wire(NAMED_LOCATIONS_REQUEST_KEY, &domain), asks::encode_string("")).await;
        }
        let status = recorder.status();
        *active = Some(started);
        Ok(status)
    }

    /// Keys to record from now on (any the recording already takes in are left as they are).
    pub async fn add(&self, keys: Vec<String>) -> anyhow::Result<usize> {
        let mut active = self.active.lock().await;
        let Some(active) = active.as_mut() else {
            anyhow::bail!("not recording");
        };
        let domain = if keys.is_empty() { String::new() } else { self.run_domain().await.unwrap_or_default() };
        let mut added = 0;
        for key in with_answers(keys).iter().map(|key| run_domain::wire(key, &domain)) {
            if !covered(&active.keys, &key) && active.keys.insert(key.clone()) {
                active
                    .subscribers
                    .push(self.subscribe(&active.recorder, &active.asks, &active.seen, &key).await?);
                added += 1;
            }
        }
        Ok(added)
    }

    /// A page's location fix (gps.rs) into the running recording; returns the messages written.
    pub async fn gps(&self, fix: &crate::gps::Fix) -> anyhow::Result<usize> {
        let active = self.active.lock().await;
        let Some(active) = active.as_ref() else {
            anyhow::bail!("not recording");
        };
        let seq = active.gps_fixes.fetch_add(1, Ordering::Relaxed) as u32;
        active.recorder.offer(crate::gps::FIX_TOPIC, Some(crate::gps::FIX_TYPE), &crate::gps::nav_sat_fix(fix, seq));
        let Some(velocity) = crate::gps::velocity(fix, seq) else {
            return Ok(1);
        };
        active.recorder.offer(crate::gps::VELOCITY_TOPIC, Some(crate::gps::VELOCITY_TYPE), &velocity);
        Ok(2)
    }

    /// Log dirs found mid-recording (a run that started after it) join it.
    pub async fn add_logs(&self, logs: LogDirs) -> anyhow::Result<Vec<String>> {
        let active = self.active.lock().await;
        let Some(active) = active.as_ref() else {
            anyhow::bail!("not recording");
        };
        logs.watch(&active.logs);
        Ok(active.logs.dirs())
    }

    pub async fn stop(&self) -> anyhow::Result<record::RecordingStatus> {
        // what the recording asked for (the robot's meshes, the sim's world) goes in before it closes
        let asks = match self.active.lock().await.as_ref() {
            Some(active) => active.asks.clone(),
            None => anyhow::bail!("not recording"),
        };
        let stopping = Instant::now();
        while !asks.settled(Instant::now()) && stopping.elapsed() < asks::SETTLE_LIMIT {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let Some(active) = self.active.lock().await.take() else {
            anyhow::bail!("not recording");
        };
        active.asks.stop();
        // undeclare first so nothing is offered after the writer closes
        for subscriber in active.subscribers {
            let _ = subscriber.undeclare().await;
        }
        let (recorder, logs) = (active.recorder, active.logs);
        tokio::task::spawn_blocking(move || {
            // the log tail's last pass writes into the recorder, so it stops first
            logs.stop();
            recorder.finish()
        })
        .await?
    }

    /// The dimos keys on the bus now (a run domain's by their `dimos/` keys): liveliness tokens, plus what is heard in a
    /// short listen.
    pub async fn discover(&self) -> anyhow::Result<Vec<String>> {
        let session = self.session().await?;
        let domain = self.run_domain().await?;
        let found: Arc<Mutex<BTreeSet<String>>> = Arc::default();
        let sink = found.clone();
        let listener = session
            .declare_subscriber(run_domain::wire("dimos/**", &domain))
            .callback(move |sample| {
                sink.lock()
                    .unwrap()
                    .insert(run_domain::plain(sample.key_expr().as_str()));
            })
            .await
            .map_err(|error| anyhow::anyhow!("zenoh: {error}"))?;
        for selector in ["dimos/**", "dimos/**/@adv/pub/**"] {
            if let Ok(replies) = session
                .liveliness()
                .get(run_domain::wire(selector, &domain))
                .timeout(std::time::Duration::from_millis(400))
                .await
            {
                while let Ok(reply) = replies.recv_async().await {
                    if let Ok(sample) = reply.result() {
                        let token = sample.key_expr().as_str();
                        found.lock().unwrap().insert(run_domain::plain(
                            token
                                .split_once("/@adv/pub/")
                                .map_or(token, |(key, _)| key),
                        ));
                    }
                }
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        let _ = listener.undeclare().await;
        let keys = found
            .lock()
            .unwrap()
            .iter()
            .filter(|key| split_key(key).is_some())
            .cloned()
            .collect();
        Ok(keys)
    }

    pub async fn is_recording(&self, path: &Option<String>) -> bool {
        self.active
            .lock()
            .await
            .as_ref()
            .is_some_and(|active| active.recorder.status().path == *path)
    }

    pub async fn status(&self) -> Status {
        let active = self.active.lock().await;
        let directory = self.directory();
        let options = self.options();
        Status {
            recording: active
                .as_ref()
                .map(|active| active.recorder.status())
                .unwrap_or_else(record::idle_status),
            keys: active
                .as_ref()
                .map(|active| active.seen.lock().unwrap().iter().cloned().collect())
                .unwrap_or_default(),
            logs: active
                .as_ref()
                .map(|active| LogStatus {
                    dirs: active.logs.dirs(),
                    lines: active.logs.lines(),
                })
                .unwrap_or_default(),
            files: record::list(&directory),
            settings: Settings {
                compression: options.compression,
                image_format: options.image_format,
            },
            directory: directory.display().to_string(),
            default_directory: self.record_dir.display().to_string(),
            recordings_root: crate::recordings::root(),
            options,
        }
    }

    /// Each key's bytes and messages per second on the bus, from the meter (started by the first ask; it keeps
    /// listening while asked at least every `METER_IDLE`). `seconds` = how long it has measured.
    pub async fn streams(self: &Arc<Self>) -> anyhow::Result<(Vec<(String, f64, f64)>, f64)> {
        let mut meter = self.meter.lock().await;
        if meter.is_none() {
            *meter = Some(self.start_meter().await?);
        }
        let open = meter.as_ref().unwrap();
        *open.asked.lock().unwrap() = Instant::now();
        let mut streams: Vec<(String, f64, f64)> = open
            .rates
            .lock()
            .unwrap()
            .iter()
            .map(|(key, (bytes, messages))| (key.clone(), *bytes, *messages))
            .collect();
        streams.sort_by(|left, right| right.1.total_cmp(&left.1));
        Ok((streams, open.started.elapsed().as_secs_f64()))
    }

    async fn start_meter(self: &Arc<Self>) -> anyhow::Result<Meter> {
        let session = self.session().await?;
        let domain = self.run_domain().await?;
        let counts: Arc<Mutex<HashMap<String, (u64, u64)>>> = Arc::default();
        let sink = counts.clone();
        let subscriber = session
            .declare_subscriber(run_domain::wire("dimos/**", &domain))
            .callback(move |sample| {
                let key = run_domain::plain(sample.key_expr().as_str());
                if split_key(&key).is_none() {
                    return;
                }
                let mut counts = sink.lock().unwrap();
                let entry = counts.entry(key).or_default();
                entry.0 += sample.payload().len() as u64;
                entry.1 += 1;
            })
            .await
            .map_err(|error| anyhow::anyhow!("zenoh: {error}"))?;
        let meter = Meter {
            subscriber,
            counts,
            rates: Arc::default(),
            asked: Arc::new(Mutex::new(Instant::now())),
            started: Instant::now(),
        };
        let (counts, rates, asked) = (
            meter.counts.clone(),
            meter.rates.clone(),
            meter.asked.clone(),
        );
        let state = self.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(1));
            tick.tick().await;
            let mut last = Instant::now();
            loop {
                tick.tick().await;
                let seconds = last.elapsed().as_secs_f64().max(0.001);
                last = Instant::now();
                let fresh = std::mem::take(&mut *counts.lock().unwrap());
                {
                    let mut rates = rates.lock().unwrap();
                    for rate in rates.values_mut() {
                        *rate = (rate.0 * 0.5, rate.1 * 0.5);
                    }
                    for (key, (bytes, messages)) in fresh {
                        let rate = rates.entry(key).or_insert((0.0, 0.0));
                        rate.0 += 0.5 * bytes as f64 / seconds;
                        rate.1 += 0.5 * messages as f64 / seconds;
                    }
                    // a key quiet for a while drops out
                    rates.retain(|_, rate| rate.1 > 0.01);
                }
                if asked.lock().unwrap().elapsed() > METER_IDLE {
                    if let Some(meter) = state.meter.lock().await.take() {
                        let _ = meter.subscriber.undeclare().await;
                    }
                    return;
                }
            }
        });
        Ok(meter)
    }
}

#[derive(Serialize)]
pub struct Status {
    pub recording: record::RecordingStatus,
    pub keys: Vec<String>,
    /// the log dirs being tailed and the lines written so far (while recording)
    logs: LogStatus,
    files: Vec<record::RecordingFile>,
    settings: Settings,
    /// where recordings go now
    directory: String,
    /// where they go when no folder is chosen
    default_directory: String,
    /// the shared recordings folder (what the Recordings app lists), if the dimos gateway or Desktop said
    recordings_root: Option<String>,
    options: Options,
}

#[derive(Serialize, Default)]
struct LogStatus {
    dirs: Vec<String>,
    lines: u64,
}

#[derive(Deserialize)]
pub struct SettingsBody {
    compression: Option<Compression>,
    image_format: Option<ImageFormat>,
    /// "" = back to the default folder
    directory: Option<String>,
    #[serde(rename = "recordNew")]
    record_new: Option<bool>,
    logs: Option<bool>,
    /// key → max messages per second (0 or null = every message)
    rates: Option<BTreeMap<String, Option<f64>>>,
}

fn error(status: StatusCode, error: impl std::fmt::Display) -> Response {
    (status, Json(json!({ "error": error.to_string() }))).into_response()
}

/// The keys a start without keys records: everything on the bus except the ones turned off in the recorder popover.
pub fn wanted(keys: &[String], chosen: &Value) -> Vec<String> {
    keys.iter()
        .filter(|key| chosen[key.as_str()].as_bool().unwrap_or(true))
        .cloned()
        .collect()
}

pub async fn status(Extract(state): Extract<Arc<State>>) -> Response {
    Json(state.status().await).into_response()
}

pub async fn start(
    Extract(api): Extract<crate::api::Api>,
    crate::api::Body(body): crate::api::Body,
) -> Response {
    let state = api.recorder.clone();
    let explicit: Option<Vec<String>> = match body.get("keys") {
        None | Some(Value::Null) => None,
        Some(keys) => match serde_json::from_value(keys.clone()) {
            Ok(keys) => Some(keys),
            Err(_) => {
                return error(
                    StatusCode::BAD_REQUEST,
                    "keys: a list of dimos keys (dimos/<topic>/<pkg.Type>)",
                )
            }
        },
    };
    // the whole bus as it comes, unless keys are given or new topics shouldn't join (then the ones on the bus now)
    let keys = match explicit {
        Some(keys) => Some(keys),
        None if state.options().record_new => None,
        None => match state.discover().await {
            Ok(keys) => Some(wanted(&keys, &api.settings.get("lv.record.topics"))),
            Err(problem) => return error(StatusCode::SERVICE_UNAVAILABLE, problem),
        },
    };
    let given: Option<LogDirs> =
        if body.get("log_dirs").is_some() || body.get("log_roots").is_some() {
            serde_json::from_value(body.clone()).ok()
        } else {
            None
        };
    let with_logs = state.options().logs;
    let logs = match given {
        Some(logs) => logs,
        None if with_logs => crate::desktop::log_dirs(&api.desktop_url, true).await,
        None => LogDirs::default(),
    };
    let name = body["name"].as_str().map(str::to_string);
    match state.start(keys, name, logs).await {
        Ok(status) => {
            follow_recording(api, status.path.clone(), with_logs);
            Json(status).into_response()
        }
        Err(problem) => error(StatusCode::CONFLICT, problem),
    }
}

/// While this recording runs, dimos runs that start later bring their log dirs.
fn follow_recording(api: crate::api::Api, path: Option<String>, logs: bool) {
    if !logs {
        return;
    }
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(10)).await;
            if !api.recorder.is_recording(&path).await {
                return;
            }
            let dirs = crate::desktop::log_dirs(&api.desktop_url, false).await;
            if !dirs.log_dirs.is_empty() {
                let _ = api.recorder.add_logs(dirs).await;
            }
        }
    });
}

pub async fn add(
    Extract(state): Extract<Arc<State>>,
    crate::api::Body(body): crate::api::Body,
) -> Response {
    let keys: Vec<String> = match serde_json::from_value(body["keys"].clone()) {
        Ok(keys) => keys,
        Err(_) => return error(StatusCode::BAD_REQUEST, "keys: a list of dimos keys"),
    };
    match state.add(keys).await {
        Ok(added) => Json(json!({ "added": added })).into_response(),
        Err(problem) => error(StatusCode::CONFLICT, problem),
    }
}

pub async fn add_logs(
    Extract(state): Extract<Arc<State>>,
    crate::api::Body(body): crate::api::Body,
) -> Response {
    let logs: LogDirs = serde_json::from_value(body).unwrap_or_default();
    match state.add_logs(logs).await {
        Ok(dirs) => Json(json!({ "dirs": dirs })).into_response(),
        Err(problem) => error(StatusCode::CONFLICT, problem),
    }
}

pub async fn gps(
    Extract(state): Extract<Arc<State>>,
    crate::api::Body(body): crate::api::Body,
) -> Response {
    let fix: crate::gps::Fix = match serde_json::from_value(body) {
        Ok(fix) => fix,
        Err(problem) => return error(StatusCode::BAD_REQUEST, format!("a GeolocationPosition's coords and timestamp: {problem}")),
    };
    match state.gps(&fix).await {
        Ok(recorded) => Json(json!({ "recorded": recorded })).into_response(),
        Err(problem) => error(StatusCode::CONFLICT, problem),
    }
}

pub async fn stop(Extract(state): Extract<Arc<State>>) -> Response {
    match state.stop().await {
        Ok(status) => Json(status).into_response(),
        Err(problem) => error(StatusCode::CONFLICT, problem),
    }
}

pub async fn settings(
    Extract(api): Extract<crate::api::Api>,
    crate::api::Body(body): crate::api::Body,
) -> Response {
    let state = api.recorder.clone();
    let body: SettingsBody = match serde_json::from_value(body) {
        Ok(body) => body,
        Err(problem) => return error(StatusCode::BAD_REQUEST, problem),
    };
    let changes_file =
        body.compression.is_some() || body.image_format.is_some() || body.directory.is_some();
    if changes_file && state.active.lock().await.is_some() {
        return error(
            StatusCode::CONFLICT,
            "can't change the format or folder while recording",
        );
    }
    if let Some(rates) = &body.rates {
        if let Some((key, _)) = rates
            .iter()
            .find(|(_, hz)| hz.is_some_and(|hz| !hz.is_finite() || hz < 0.0))
        {
            return error(
                StatusCode::BAD_REQUEST,
                format!("rates.{key}: messages per second, 0 or more"),
            );
        }
    }
    let mut patch = serde_json::Map::new();
    if let Some(compression) = body.compression {
        patch.insert("compression".into(), json!(compression));
    }
    if let Some(format) = body.image_format {
        patch.insert("image_format".into(), json!(format));
    }
    if let Some(directory) = body.directory {
        let directory = directory.trim();
        patch.insert(
            "directory".into(),
            if directory.is_empty() {
                Value::Null
            } else {
                json!(directory)
            },
        );
    }
    if let Some(record_new) = body.record_new {
        patch.insert("recordNew".into(), json!(record_new));
    }
    if let Some(logs) = body.logs {
        patch.insert("logs".into(), json!(logs));
    }
    if let Some(rates) = body.rates {
        let mut merged = api.settings.get(OPTIONS_KEY)["rates"]
            .as_object()
            .cloned()
            .unwrap_or_default();
        for (key, hz) in rates {
            match hz.filter(|hz| *hz > 0.0) {
                Some(hz) => merged.insert(key, json!(hz)),
                None => merged.remove(&key),
            };
        }
        patch.insert("rates".into(), Value::Object(merged));
    }
    if !patch.is_empty() {
        let value = api.settings.merge(OPTIONS_KEY, &patch);
        api.annotations
            .broadcast(json!({ "type": "settings", "key": OPTIONS_KEY, "value": value }));
    }
    Json(state.status().await).into_response()
}

/// Each stream's bytes and messages per second on the bus right now (the meter listens while this is polled).
pub async fn streams(Extract(state): Extract<Arc<State>>) -> Response {
    match state.streams().await {
        Ok((streams, seconds)) => {
            let options = state.options();
            let chosen = state.settings.get("lv.record.topics");
            let list: Vec<Value> = streams
                .into_iter()
                .filter_map(|(key, bytes, messages)| {
                    let (topic, msg_type) = split_key(&key)?;
                    Some(json!({
                        "key": key,
                        "topic": topic,
                        "type": msg_type,
                        "bytesPerSecond": bytes.round(),
                        "messagesPerSecond": (messages * 10.0).round() / 10.0,
                        "recorded": chosen[key.as_str()].as_bool().unwrap_or(true),
                        "maxRate": options.rates.get(&key),
                    }))
                })
                .collect();
            Json(json!({ "streams": list, "seconds": seconds })).into_response()
        }
        Err(problem) => error(StatusCode::SERVICE_UNAVAILABLE, problem),
    }
}

pub async fn delete_file(
    Extract(state): Extract<Arc<State>>,
    Path(name): Path<String>,
) -> Response {
    let directory = state.directory();
    let path = match record::resolve(&directory, &name) {
        Ok(path) => path,
        Err(problem) => return error(StatusCode::BAD_REQUEST, problem),
    };
    if let Some(active) = state.active.lock().await.as_ref() {
        if active.recorder.is_writing_to(&path) {
            return error(StatusCode::CONFLICT, "that recording is still running");
        }
    }
    match tokio::fs::remove_file(&path).await {
        Ok(()) => Json(json!({ "ok": true, "removed": name })).into_response(),
        Err(problem) => error(StatusCode::NOT_FOUND, problem),
    }
}

pub async fn download_file(
    Extract(state): Extract<Arc<State>>,
    Path(name): Path<String>,
) -> Response {
    let directory = state.directory();
    let path = match record::resolve(&directory, &name) {
        Ok(path) => path,
        Err(problem) => return error(StatusCode::BAD_REQUEST, problem),
    };
    match tokio::fs::File::open(&path).await {
        Ok(file) => (
            [
                (header::CONTENT_TYPE, "application/octet-stream".to_string()),
                (
                    header::CONTENT_DISPOSITION,
                    format!("attachment; filename=\"{name}\""),
                ),
            ],
            Body::from_stream(tokio_util::io::ReaderStream::new(file)),
        )
            .into_response(),
        Err(problem) => error(StatusCode::NOT_FOUND, problem),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::Request;
    use tower::ServiceExt;

    #[test]
    fn dimos_keys_split_into_topic_and_type() {
        assert_eq!(
            split_key("dimos/odom/nav_msgs.Odometry"),
            Some(("/odom".into(), "nav_msgs.Odometry".into()))
        );
        assert_eq!(
            split_key("dimos/head/left/image/sensor_msgs.Image"),
            Some(("/head/left/image".into(), "sensor_msgs.Image".into()))
        );
        assert_eq!(split_key("dimos/**"), None);
        assert_eq!(split_key("other/odom/nav_msgs.Odometry"), None);
        assert_eq!(split_key("dimos-domains/run1/odom/nav_msgs.Odometry"), Some(("/odom".into(), "nav_msgs.Odometry".into())));
        assert_eq!(split_key("dimos/odom/notatype"), None);
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("controller_test_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    async fn call(
        app: &axum::Router,
        method: &str,
        uri: &str,
        body: &str,
    ) -> (StatusCode, serde_json::Value) {
        let request = Request::builder()
            .method(method)
            .uri(uri)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null),
        )
    }

    #[tokio::test]
    async fn status_lists_files_and_refuses_paths_outside_the_directory() {
        let dir = temp_dir("status");
        std::fs::write(dir.join("a.mcap"), b"x").unwrap();
        std::fs::write(dir.join("notes.txt"), b"x").unwrap();
        let app = crate::api::test_router(Arc::new(State::new(dir.clone(), String::new())));
        let (status, body) = call(&app, "GET", "/api/recorder", "").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["recording"]["active"], false);
        let names: Vec<_> = body["files"]
            .as_array()
            .unwrap()
            .iter()
            .map(|file| file["name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(names, vec!["a.mcap"]);
        let (status, _) = call(&app, "DELETE", "/api/recorder/files/..%2Fnotes.txt", "").await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = call(&app, "DELETE", "/api/recorder/files/a.mcap", "").await;
        assert_eq!(status, StatusCode::OK);
        assert!(!dir.join("a.mcap").exists());
        let (status, _) = call(&app, "POST", "/api/recorder/stop", "").await;
        assert_eq!(status, StatusCode::CONFLICT);
    }

    /// A real zenoh round trip on loopback: what's published on a chosen key lands in the mcap under its topic.
    #[tokio::test(flavor = "multi_thread")]
    async fn records_chosen_keys_from_zenoh_into_an_mcap() {
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let mut config = zenoh::Config::default();
        config
            .insert_json5("listen/endpoints", &format!(r#"["tcp/127.0.0.1:{port}"]"#))
            .unwrap();
        config
            .insert_json5("scouting/multicast/enabled", "false")
            .unwrap();
        let robot = zenoh::open(config).await.unwrap();
        let dir = temp_dir("zenoh");
        let state = Arc::new(State::new(dir.clone(), format!("tcp/127.0.0.1:{port}")));
        let app = crate::api::test_router(state.clone());
        let (status, body) = call(
            &app,
            "POST",
            "/api/recorder/start",
            r#"{"keys":["dimos/test_cmd/geometry_msgs.Twist"],"name":"zenoh.mcap"}"#,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        let twist = crate::msgs::encode_twist([0.5, 0.0, 0.0], [0.0, 0.0, 0.25]);
        for _ in 0..5 {
            robot
                .put("dimos/test_cmd/geometry_msgs.Twist", twist.clone())
                .await
                .unwrap();
            robot
                .put("dimos/not_chosen/geometry_msgs.Twist", twist.clone())
                .await
                .unwrap();
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let (status, body) = call(&app, "POST", "/api/recorder/stop", "").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"], 5);
        let bytes = std::fs::read(dir.join("zenoh.mcap")).unwrap();
        let topics: Vec<String> = mcap::MessageStream::new(&bytes)
            .unwrap()
            .map(|message| message.unwrap().channel.topic.clone())
            .collect();
        assert_eq!(topics, vec!["/test_cmd"; 5]);
        robot.close().await.unwrap();
    }

    /// A hosted run's streams are in its run domain: a recording of `dimos/` keys takes them from there (found on the bus,
    /// no Desktop here), under their plain topics, and leaves the same keys outside the domain out.
    #[tokio::test(flavor = "multi_thread")]
    async fn records_a_run_domains_streams_by_their_plain_keys() {
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let mut config = zenoh::Config::default();
        config.insert_json5("listen/endpoints", &format!(r#"["tcp/127.0.0.1:{port}"]"#)).unwrap();
        config.insert_json5("scouting/multicast/enabled", "false").unwrap();
        let robot = zenoh::open(config).await.unwrap();
        let dir = temp_dir("domain");
        let state = Arc::new(State::new(dir.clone(), format!("tcp/127.0.0.1:{port}")));
        state.session().await.unwrap();
        let twist = crate::msgs::encode_twist([0.5, 0.0, 0.0], [0.0, 0.0, 0.25]);
        // the run's streams keep coming, so the backend's short listen hears its domain
        let sending = robot.clone();
        let beat = twist.clone();
        let keep_sending = tokio::spawn(async move {
            loop {
                sending.put("dimos-domains/20261120-101500-go2/odom/nav_msgs.Odometry", beat.clone()).await.unwrap();
                tokio::time::sleep(std::time::Duration::from_millis(30)).await;
            }
        });
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        assert_eq!(state.run_domain().await.unwrap(), "20261120-101500-go2");
        let app = crate::api::test_router(state.clone());
        let (status, body) = call(&app, "POST", "/api/recorder/start", r#"{"keys":["dimos/test_cmd/geometry_msgs.Twist"],"name":"domain.mcap"}"#).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        for _ in 0..5 {
            robot.put("dimos-domains/20261120-101500-go2/test_cmd/geometry_msgs.Twist", twist.clone()).await.unwrap();
            robot.put("dimos/test_cmd/geometry_msgs.Twist", twist.clone()).await.unwrap();
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let (status, body) = call(&app, "POST", "/api/recorder/stop", "").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"], 5);
        let bytes = std::fs::read(dir.join("domain.mcap")).unwrap();
        let topics: Vec<String> = mcap::MessageStream::new(&bytes).unwrap().map(|message| message.unwrap().channel.topic.clone()).collect();
        assert_eq!(topics, vec!["/test_cmd"; 5]);
        keep_sending.abort();
        robot.close().await.unwrap();
    }

    /// A hosted run's remote hosts keep their log files on their own machines: their lines are recorded from the bus,
    /// one channel per host.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_recording_holds_every_hosts_run_log() {
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let mut config = zenoh::Config::default();
        config.insert_json5("listen/endpoints", &format!(r#"["tcp/127.0.0.1:{port}"]"#)).unwrap();
        config.insert_json5("scouting/multicast/enabled", "false").unwrap();
        let robot = zenoh::open(config).await.unwrap();
        let dir = temp_dir("hostlogs");
        let state = Arc::new(State::new(dir.clone(), format!("tcp/127.0.0.1:{port}")));
        let app = crate::api::test_router(state.clone());
        let (status, body) = call(&app, "POST", "/api/recorder/start", r#"{"keys":["dimos/test_cmd/geometry_msgs.Twist"],"name":"hostlogs.mcap"}"#).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        robot.put("dimos/runs/20261209-154356-6040-m20/logs/deef834b", "16:02:26.135 [inf][dimos/core/native_module.py   ] dock sweeps\n").await.unwrap();
        robot.put("dimos/runs/20261209-154356-6040-m20/logs/a3fab2f4", "16:02:27.000 [war][dimos/core/native_module.py   ] slow\n").await.unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let (status, body) = call(&app, "POST", "/api/recorder/stop", "").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let bytes = std::fs::read(dir.join("hostlogs.mcap")).unwrap();
        let logs: Vec<(String, Value)> = mcap::MessageStream::new(&bytes)
            .unwrap()
            .map(|message| message.unwrap())
            .map(|message| (message.channel.topic.clone(), serde_json::from_slice(&message.data).unwrap()))
            .collect();
        let topics: BTreeSet<&str> = logs.iter().map(|(topic, _)| topic.as_str()).collect();
        assert_eq!(topics, BTreeSet::from(["/dimos/logs/host-a3fab2f4", "/dimos/logs/host-deef834b"]));
        assert!(logs.iter().any(|(_, log)| log["message"] == "dock sweeps" && log["level"] == 2));
        robot.close().await.unwrap();
    }

    /// A page's GPS fixes (Recording options → Advanced → Device GPS) go into the running recording as their own streams.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_devices_gps_fixes_are_recorded() {
        let dir = temp_dir("gps");
        let state = Arc::new(State::new(dir.clone(), String::new()));
        let app = crate::api::test_router(state.clone());
        let fix = r#"{"timestamp":1796803346000,"latitude":30.6,"longitude":-96.3,"accuracy":4.9,"altitude":null,"altitudeAccuracy":null,"heading":90,"speed":1.5}"#;
        let (status, _) = call(&app, "POST", "/api/recorder/gps", fix).await;
        assert_eq!(status, StatusCode::CONFLICT);
        let (status, body) = call(&app, "POST", "/api/recorder/start", r#"{"keys":[],"name":"gps.mcap"}"#).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = call(&app, "POST", "/api/recorder/gps", fix).await;
        assert_eq!((status, body["recorded"].as_u64()), (StatusCode::OK, Some(2)), "{body}");
        let (status, _) = call(&app, "POST", "/api/recorder/gps", r#"{"latitude":1}"#).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, body) = call(&app, "POST", "/api/recorder/stop", "").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let bytes = std::fs::read(dir.join("gps.mcap")).unwrap();
        let channels: BTreeMap<String, String> = mcap::MessageStream::new(&bytes)
            .unwrap()
            .map(|message| message.unwrap())
            .map(|message| (message.channel.topic.clone(), message.channel.schema.as_ref().map(|schema| schema.name.clone()).unwrap_or_default()))
            .collect();
        assert_eq!(channels.get("/device_gps").map(String::as_str), Some("sensor_msgs/msg/NavSatFix"));
        assert_eq!(channels.get("/device_gps_velocity").map(String::as_str), Some("geometry_msgs/msg/TwistStamped"));
    }

    /// Named locations are sent only on a change or when asked: a recording of other keys still asks at its start, so the
    /// file holds the list (and can be a premap with its locations).
    #[tokio::test(flavor = "multi_thread")]
    async fn a_recording_asks_for_the_named_locations() {
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let mut config = zenoh::Config::default();
        config.insert_json5("listen/endpoints", &format!(r#"["tcp/127.0.0.1:{port}"]"#)).unwrap();
        config.insert_json5("scouting/multicast/enabled", "false").unwrap();
        let robot = zenoh::open(config).await.unwrap();
        // the module: each request answered with its list (the bytes don't matter here)
        let answers = robot.clone();
        let _module = robot
            .declare_subscriber(NAMED_LOCATIONS_REQUEST_KEY)
            .callback(move |_| {
                let answers = answers.clone();
                tokio::spawn(async move { answers.put(NAMED_LOCATIONS_KEY, b"the list".to_vec()).await.unwrap() });
            })
            .await
            .unwrap();
        let dir = temp_dir("named_locations");
        let state = Arc::new(State::new(dir.clone(), format!("tcp/127.0.0.1:{port}")));
        let app = crate::api::test_router(state.clone());
        let (status, body) = call(&app, "POST", "/api/recorder/start", r#"{"keys":["dimos/test_cmd/geometry_msgs.Twist"],"name":"named.mcap"}"#).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        tokio::time::sleep(std::time::Duration::from_millis(800)).await;
        let (status, body) = call(&app, "POST", "/api/recorder/stop", "").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let bytes = std::fs::read(dir.join("named.mcap")).unwrap();
        let topics: Vec<String> = mcap::MessageStream::new(&bytes).unwrap().map(|message| message.unwrap().channel.topic.clone()).collect();
        assert_eq!(topics, vec!["/named_locations"]);
        robot.close().await.unwrap();
    }

    /// A recorded /robot_description asks for its meshes, so the file holds them on /file_info though no viewer asked.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_recording_asks_for_the_meshes_its_urdf_names() {
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let mut config = zenoh::Config::default();
        config.insert_json5("listen/endpoints", &format!(r#"["tcp/127.0.0.1:{port}"]"#)).unwrap();
        config.insert_json5("scouting/multicast/enabled", "false").unwrap();
        let robot = zenoh::open(config).await.unwrap();
        // the robot's UrdfManager: each name on /file_request answered with a MeshFile on /file_info
        let answers = robot.clone();
        let _manager = robot
            .declare_subscriber("dimos/file_request/std_msgs.String")
            .callback(move |sample| {
                let bytes = sample.payload().to_bytes();
                let uri = crate::msgs::Reader::new(&bytes);
                let mut reader = uri;
                reader.expect_fingerprint(&crate::msgs::STRING_FINGERPRINT).unwrap();
                let uri = reader.string().unwrap();
                // an empty request asks for the URDF, sent below
                if uri.is_empty() {
                    return;
                }
                let mut mesh = 0f64.to_le_bytes().to_vec();
                mesh.extend_from_slice(&(uri.len() as u32).to_le_bytes());
                mesh.extend_from_slice(uri.as_bytes());
                mesh.extend_from_slice(b"solid x");
                let answers = answers.clone();
                // c comes on a topic under /file_info, the rest on /file_info itself
                let key = if uri.ends_with("c.stl") { "dimos/file_info/r/files.MeshFile" } else { "dimos/file_info/files.MeshFile" };
                tokio::spawn(async move { answers.put(key, mesh).await.unwrap() });
            })
            .await
            .unwrap();
        let dir = temp_dir("meshes");
        let state = Arc::new(State::new(dir.clone(), format!("tcp/127.0.0.1:{port}")));
        let app = crate::api::test_router(state.clone());
        let (status, body) = call(
            &app,
            "POST",
            "/api/recorder/start",
            r#"{"keys":["dimos/robot_description/std_msgs.String"],"name":"meshes.mcap"}"#,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        let urdf = r#"<robot name="r"><link name="a"><visual><geometry><mesh filename="package://r/a.stl"/></geometry></visual></link><link name="b"><visual><geometry><mesh filename="package://r/b.stl"/></geometry></visual></link><link name="c"><visual><geometry><mesh filename="package://r/c.stl"/></geometry></visual></link></robot>"#;
        robot.put("dimos/robot_description/std_msgs.String", asks::encode_string(urdf)).await.unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(2000)).await;
        let (status, body) = call(&app, "POST", "/api/recorder/stop", "").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let bytes = std::fs::read(dir.join("meshes.mcap")).unwrap();
        let mut meshes: Vec<String> = mcap::MessageStream::new(&bytes)
            .unwrap()
            .map(|message| message.unwrap())
            .filter(|message| message.channel.topic.starts_with("/file_info"))
            .map(|message| format!("{} {}", message.channel.topic, asks::file_uri(&message.data).unwrap()))
            .collect();
        meshes.sort();
        assert_eq!(meshes, vec!["/file_info package://r/a.stl", "/file_info package://r/b.stl", "/file_info/r package://r/c.stl"]);
        robot.close().await.unwrap();
    }

    /// A recording of the whole bus: the URDF a robot sends only when asked (`*.urdf` on /render_file_request), each of
    /// its files answered late, all in the file though stop comes as soon as the URDF does; an unticked topic left out.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_whole_bus_recording_holds_the_urdf_and_its_files_but_not_unticked_topics() {
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let mut config = zenoh::Config::default();
        config.insert_json5("listen/endpoints", &format!(r#"["tcp/127.0.0.1:{port}"]"#)).unwrap();
        config.insert_json5("scouting/multicast/enabled", "false").unwrap();
        let robot = zenoh::open(config).await.unwrap();
        let urdf = r#"<robot name="r"><link name="a"><visual><geometry><mesh filename="/robot/a.stl"/></geometry></visual></link><link name="b"><visual><geometry><mesh filename="/robot/b.stl"/></geometry></visual></link></robot>"#;
        let file = |uri: &str, data: &[u8]| {
            let mut file = 0f64.to_le_bytes().to_vec();
            file.extend_from_slice(&(uri.len() as u32).to_le_bytes());
            file.extend_from_slice(uri.as_bytes());
            file.extend_from_slice(data);
            file
        };
        let heard_urdf = Arc::new(AtomicU64::new(0));
        let heard = heard_urdf.clone();
        let answers = robot.clone();
        let _manager = robot
            .declare_subscriber("dimos/render_file_request/std_msgs.String")
            .callback(move |sample| {
                let bytes = sample.payload().to_bytes();
                let mut reader = crate::msgs::Reader::new(&bytes);
                reader.expect_fingerprint(&crate::msgs::STRING_FINGERPRINT).unwrap();
                let uri = reader.string().unwrap();
                let answers = answers.clone();
                let reply = if uri.ends_with(".urdf") {
                    heard.fetch_add(1, Ordering::Relaxed);
                    file(&uri, urdf.as_bytes())
                } else {
                    file(&uri, b"solid x")
                };
                let late = !uri.ends_with(".urdf");
                tokio::spawn(async move {
                    if late {
                        tokio::time::sleep(std::time::Duration::from_millis(700)).await;
                    }
                    answers.put("dimos/file_info/files.File", reply).await.unwrap();
                });
            })
            .await
            .unwrap();
        let dir = temp_dir("whole_bus");
        let state = Arc::new(State::new(dir.clone(), format!("tcp/127.0.0.1:{port}")));
        let mut unticked = serde_json::Map::new();
        unticked.insert("dimos/noise/std_msgs.String".into(), json!(false));
        state.settings.merge("lv.record.topics", &unticked);
        let app = crate::api::test_router(state.clone());
        let (status, body) = call(&app, "POST", "/api/recorder/start", r#"{"name":"bus.mcap"}"#).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        for _ in 0..50 {
            robot.put("dimos/noise/std_msgs.String", asks::encode_string("x")).await.unwrap();
            robot.put("dimos/heard/std_msgs.String", asks::encode_string("y")).await.unwrap();
            if heard_urdf.load(Ordering::Relaxed) > 0 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        assert!(heard_urdf.load(Ordering::Relaxed) > 0, "the recorder never asked for the URDF");
        robot.put("dimos/heard/std_msgs.String", asks::encode_string("y")).await.unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        let (status, body) = call(&app, "POST", "/api/recorder/stop", "").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let bytes = std::fs::read(dir.join("bus.mcap")).unwrap();
        let mut topics = BTreeSet::new();
        let mut files = BTreeSet::new();
        for message in mcap::MessageStream::new(&bytes).unwrap() {
            let message = message.unwrap();
            topics.insert(message.channel.topic.clone());
            if message.channel.topic == "/file_info" {
                files.insert(asks::file_uri(&message.data).unwrap());
            }
        }
        assert_eq!(files.into_iter().collect::<Vec<_>>(), vec!["*.urdf", "/robot/a.stl", "/robot/b.stl"]);
        assert!(topics.contains("/heard"), "{topics:?}");
        assert!(!topics.contains("/noise"), "{topics:?}");
        robot.close().await.unwrap();
    }

    /// Through the HTTP API: dimos log lines written while a recording runs land in the mcap on their own channel.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_recording_holds_the_logs() {
        let dir = temp_dir("logs");
        let run = dir.join("run");
        std::fs::create_dir_all(&run).unwrap();
        std::fs::write(
            run.join("main.jsonl"),
            "{\"event\": \"old\", \"level\": \"info\"}\n",
        )
        .unwrap();
        let state = Arc::new(State::new(dir.clone(), String::new()));
        let annotations = Arc::new(crate::annotations::Annotations::default());
        let _ = annotations;
        let app = crate::api::test_router(state.clone());
        let start = serde_json::json!({ "keys": [], "name": "full.mcap", "log_dirs": [run.display().to_string()] }).to_string();
        let (status, body) = call(&app, "POST", "/api/recorder/start", &start).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        {
            use std::io::Write;
            let mut file = std::fs::OpenOptions::new()
                .append(true)
                .open(run.join("main.jsonl"))
                .unwrap();
            writeln!(file, r#"{{"event": "went wrong", "level": "error", "logger": "dimos/x.py", "timestamp": "2026-10-03T08:00:00Z", "lineno": 3}}"#).unwrap();
        }
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        let (_, body) = call(&app, "GET", "/api/recorder", "").await;
        assert_eq!(body["logs"]["lines"], 1, "{body}");
        let (status, body) = call(&app, "POST", "/api/recorder/stop", "").await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let bytes = std::fs::read(dir.join("full.mcap")).unwrap();
        let mut seen: Vec<(String, String, String, serde_json::Value)> = Vec::new();
        for message in mcap::MessageStream::new(&bytes).unwrap() {
            let message = message.unwrap();
            let schema = message
                .channel
                .schema
                .as_ref()
                .map(|schema| schema.name.clone())
                .unwrap_or_default();
            seen.push((
                message.channel.topic.clone(),
                schema,
                message.channel.message_encoding.clone(),
                serde_json::from_slice(&message.data).unwrap(),
            ));
        }
        let on = |topic: &str| {
            seen.iter()
                .filter(|seen| seen.0 == topic)
                .collect::<Vec<_>>()
        };
        let logs = on("/dimos/logs/main");
        assert_eq!(logs.len(), 1);
        assert_eq!(
            (logs[0].1.as_str(), logs[0].2.as_str()),
            ("foxglove.Log", "json")
        );
        assert_eq!(logs[0].3["message"], "went wrong");
        assert_eq!(logs[0].3["level"], 4);
        // the log line keeps its own time, which is before this recording: mcap's summary still covers it
        let summary = mcap::Summary::read(&bytes).unwrap().unwrap();
        assert_eq!(summary.stats.unwrap().message_count, 1);
    }

    #[test]
    fn options_read_leniently() {
        let options = Options::from_value(&json!({
            "recordNew": false,
            "compression": "zstd",
            "image_format": "bogus",
            "directory": "  /tmp/x ",
            "rates": { "dimos/a/x.Y": 5, "dimos/b/x.Y": 0, "dimos/c/x.Y": "fast", "dimos/d/x.Y": -1 },
        }));
        assert!(!options.record_new);
        assert_eq!(options.compression, Compression::Zstd);
        assert_eq!(
            options.image_format,
            ImageFormat::Raw,
            "a format it doesn't know keeps the default"
        );
        assert_eq!(options.directory, "/tmp/x");
        assert!(options.logs);
        assert_eq!(
            options.rates.into_iter().collect::<Vec<_>>(),
            vec![("dimos/a/x.Y".to_string(), 5.0)]
        );
        assert_eq!(Options::from_value(&Value::Null), Options::default());
    }

    #[test]
    fn a_max_rate_keeps_one_message_per_interval() {
        let throttle = Throttle::default();
        let ms = 1_000_000u64;
        // a 100 Hz source kept to 10 Hz: one in ten
        let kept = (1..=300u64)
            .filter(|tick| throttle.admit(tick * 10 * ms, Some(10.0)))
            .count();
        assert!((30..=31).contains(&kept), "{kept}");
        // a 10 Hz source at 10 Hz loses nothing to jitter
        let throttle = Throttle::default();
        let kept = (1..=50u64)
            .filter(|tick| throttle.admit(tick * 100 * ms + (tick % 3) * 4 * ms, Some(10.0)))
            .count();
        assert_eq!(kept, 50);
        assert!((0..5).all(|_| throttle.admit(0, None)));
    }

    #[test]
    fn everything_is_recorded_unless_turned_off() {
        let keys = vec![
            "dimos/odom/nav_msgs.Odometry".to_string(),
            "dimos/rpc/x/req/std_msgs.String".to_string(),
            "dimos/color_image/sensor_msgs.Image".to_string(),
        ];
        let chosen = json!({ "dimos/color_image/sensor_msgs.Image": false });
        assert_eq!(wanted(&keys, &chosen), keys[..2].to_vec());
        assert_eq!(wanted(&keys, &Value::Null), keys);
    }

    /// The options are the lv.record.options setting: saved, reported, validated, and only the file's format and folder
    /// are held still while recording.
    #[tokio::test]
    async fn options_are_saved_and_the_folder_waits_for_the_recording_to_end() {
        let dir = temp_dir("options");
        let state = Arc::new(State::new(dir.clone(), String::new()));
        let app = crate::api::test_router(state.clone());
        let elsewhere = dir.join("elsewhere");
        let body = json!({ "directory": elsewhere.display().to_string(), "logs": false, "rates": { "dimos/a/x.Y": 2.5 } });
        let (status, body) = call(&app, "PUT", "/api/recorder/settings", &body.to_string()).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["directory"], elsewhere.display().to_string());
        assert_eq!(body["default_directory"], dir.display().to_string());
        assert_eq!(body["options"]["logs"], false);
        assert_eq!(body["options"]["rates"]["dimos/a/x.Y"], 2.5);
        assert_eq!(
            state.settings.get(OPTIONS_KEY)["directory"],
            elsewhere.display().to_string()
        );
        let (status, _) = call(
            &app,
            "PUT",
            "/api/recorder/settings",
            r#"{"rates":{"dimos/a/x.Y":-3}}"#,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        let start = json!({ "keys": [], "name": "held.mcap", "log_dirs": [] }).to_string();
        let (status, body) = call(&app, "POST", "/api/recorder/start", &start).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(
            elsewhere.join("held.mcap").exists(),
            "it records into the chosen folder"
        );
        let (status, _) = call(&app, "PUT", "/api/recorder/settings", r#"{"directory":""}"#).await;
        assert_eq!(status, StatusCode::CONFLICT);
        let (status, body) = call(
            &app,
            "PUT",
            "/api/recorder/settings",
            r#"{"rates":{"dimos/a/x.Y":null},"recordNew":false}"#,
        )
        .await;
        assert_eq!(
            status,
            StatusCode::OK,
            "rates and recordNew change any time: {body}"
        );
        assert_eq!(body["options"]["rates"], json!({}));
        assert_eq!(body["options"]["recordNew"], false);
        let (status, _) = call(&app, "POST", "/api/recorder/stop", "").await;
        assert_eq!(status, StatusCode::OK);
        let (status, body) =
            call(&app, "PUT", "/api/recorder/settings", r#"{"directory":""}"#).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            body["directory"],
            dir.display().to_string(),
            "\"\" goes back to the default"
        );
    }

    /// The meter hears what's on the bus and ranks it by bytes per second.
    #[tokio::test(flavor = "multi_thread")]
    async fn the_meter_ranks_streams_by_bandwidth() {
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let mut config = zenoh::Config::default();
        config
            .insert_json5("listen/endpoints", &format!(r#"["tcp/127.0.0.1:{port}"]"#))
            .unwrap();
        config
            .insert_json5("scouting/multicast/enabled", "false")
            .unwrap();
        let robot = zenoh::open(config).await.unwrap();
        let state = Arc::new(State::new(
            temp_dir("meter"),
            format!("tcp/127.0.0.1:{port}"),
        ));
        let app = crate::api::test_router(state.clone());
        let (status, _) = call(&app, "GET", "/api/recorder/streams", "").await;
        assert_eq!(status, StatusCode::OK);
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        for _ in 0..25 {
            robot
                .put("dimos/big/sensor_msgs.Image", vec![0u8; 20_000])
                .await
                .unwrap();
            robot
                .put("dimos/small/nav_msgs.Odometry", vec![0u8; 100])
                .await
                .unwrap();
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        let (status, body) = call(&app, "GET", "/api/recorder/streams", "").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let streams = body["streams"].as_array().unwrap();
        let topics: Vec<_> = streams
            .iter()
            .map(|stream| stream["topic"].as_str().unwrap())
            .collect();
        assert_eq!(topics, vec!["/big", "/small"], "{body}");
        let big = streams[0]["bytesPerSecond"].as_f64().unwrap();
        assert!(big > 50_000.0 && big < 400_000.0, "{big}");
        assert_eq!(streams[0]["recorded"], true);
        robot.close().await.unwrap();
    }

    #[tokio::test]
    async fn settings_change_and_are_reported() {
        let app =
            crate::api::test_router(Arc::new(State::new(temp_dir("settings"), String::new())));
        let (status, body) = call(
            &app,
            "PUT",
            "/api/recorder/settings",
            r#"{"compression":"zstd","image_format":"png"}"#,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["settings"]["compression"], "zstd");
        assert_eq!(body["settings"]["image_format"], "png");
    }
}

