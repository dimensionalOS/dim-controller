//! Each dimos HardwareModule's hardware.usda and the files it names, kept on disk by sha256 (`<dataDir>/hardware_cache`)
//! from every hardware_file_response heard on the bus (whoever asked), so a recording can hold them though the page
//! that asked is long gone. A module answers on `<namespace>/hardware_file_response` with a files.File
//! (dimos/msgs/files/File.py, byte for byte as the frontend's core/fileMessage.ts), asked on
//! `<namespace>/hardware_file_request` with one naming the uri (and the sha256 already held, If-None-Match style).
//! A recording's start writes each known module's files into it from here and asks for what's missing; a recording
//! read back (`load_mcap`) fills the cache from its files.File channels, so a replay draws the hardware too.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use anyhow::{bail, Result};

/// the name every HardwareModule serves its USD as
pub const HARDWARE_USD: &str = "hardware.usda";
pub const FILE_TYPE: &str = "files.File";
/// every module's answers, at any depth (zenoh's `**` also matches none: the top level's)
pub const RESPONSES: &str = "dimos/**/hardware_file_response/files.File";

// flags in the uri length's top bits, so a File with data and no sha256 is the plain `<ts><uri length><uri><data>`
const HAS_SHA256: u32 = 1 << 31;
const NO_DATA: u32 = 1 << 30;
const URI_LENGTH: u32 = NO_DATA - 1;

#[derive(Clone, Debug, PartialEq, Default)]
pub struct FileMessage {
    /// seconds since the epoch the message was made
    pub ts: f64,
    /// relative to the module that serves it
    pub uri: String,
    /// `sha256:<64 hex>`
    pub sha256: Option<String>,
    /// None: a header only
    pub data: Option<Vec<u8>>,
}

/// `<f64 ts><u32 uri length | flags><uri>[<u16 hash length><hash>][data: the rest]`, little-endian.
pub fn encode_file(file: &FileMessage) -> Vec<u8> {
    let mut out = Vec::with_capacity(32 + file.uri.len() + file.data.as_ref().map_or(0, Vec::len));
    out.extend_from_slice(&file.ts.to_le_bytes());
    let flags = if file.sha256.is_some() { HAS_SHA256 } else { 0 } | if file.data.is_none() { NO_DATA } else { 0 };
    out.extend_from_slice(&(file.uri.len() as u32 | flags).to_le_bytes());
    out.extend_from_slice(file.uri.as_bytes());
    if let Some(hash) = &file.sha256 {
        out.extend_from_slice(&(hash.len() as u16).to_le_bytes());
        out.extend_from_slice(hash.as_bytes());
    }
    if let Some(data) = &file.data {
        out.extend_from_slice(data);
    }
    out
}

pub fn decode_file(bytes: &[u8]) -> Result<FileMessage> {
    let need = |at: usize, length: usize| -> Result<()> {
        if at + length > bytes.len() {
            bail!("files.File cut short: {} bytes, its header needs {}", bytes.len(), at + length);
        }
        Ok(())
    };
    need(0, 12)?;
    let ts = f64::from_le_bytes(bytes[0..8].try_into()?);
    let length = u32::from_le_bytes(bytes[8..12].try_into()?);
    let uri_length = (length & URI_LENGTH) as usize;
    need(12, uri_length)?;
    let uri = String::from_utf8_lossy(&bytes[12..12 + uri_length]).into_owned();
    let mut at = 12 + uri_length;
    let mut file = FileMessage { ts, uri, ..Default::default() };
    if length & HAS_SHA256 != 0 {
        need(at, 2)?;
        let length = u16::from_le_bytes(bytes[at..at + 2].try_into()?) as usize;
        need(at + 2, length)?;
        file.sha256 = Some(String::from_utf8_lossy(&bytes[at + 2..at + 2 + length]).into_owned());
        at += 2 + length;
    }
    if length & NO_DATA == 0 {
        file.data = Some(bytes[at..].to_vec());
    }
    Ok(file)
}

/// `dimos/go2/lidar/hardware_file_response/files.File` → go2/lidar, the top level's → "", anything else → None.
pub fn namespace_of_key(key: &str) -> Option<String> {
    let rest = key.strip_prefix("dimos/")?.strip_suffix("hardware_file_response/files.File")?;
    if rest.is_empty() {
        return Some(String::new());
    }
    Some(rest.strip_suffix('/')?.to_string())
}

fn under(namespace: &str, name: &str) -> String {
    if namespace.is_empty() { format!("dimos/{name}/{FILE_TYPE}") } else { format!("dimos/{namespace}/{name}/{FILE_TYPE}") }
}

/// where the module in `namespace` takes requests ("" = the top level)
pub fn request_key(namespace: &str) -> String {
    under(namespace, "hardware_file_request")
}

pub fn response_key(namespace: &str) -> String {
    under(namespace, "hardware_file_response")
}

/// The recording topic a module's answers are written under (`/go2/hardware_file_response`).
pub fn response_topic(namespace: &str) -> String {
    if namespace.is_empty() { "/hardware_file_response".into() } else { format!("/{namespace}/hardware_file_response") }
}

/// The namespaces a frame could be a module's frame in, innermost first: `a/b/link` → a/b, a, "".
pub fn frame_prefixes(frame: &str) -> Vec<String> {
    let parts: Vec<&str> = frame.split('/').filter(|part| !part.is_empty()).collect();
    let mut prefixes: Vec<String> = (1..parts.len()).rev().map(|count| parts[..count].join("/")).collect();
    prefixes.push(String::new());
    prefixes
}

/// Every asset a USD layer names (`@path@`), with the hash its `assetInfo` gives it (`string version = "sha256:..."`).
pub fn usd_assets(text: &str) -> BTreeMap<String, Option<String>> {
    let mut assets: BTreeMap<String, Option<String>> = BTreeMap::new();
    let mut rest = text;
    while let Some(start) = rest.find('@') {
        let after = &rest[start + 1..];
        let Some(end) = after.find('@') else { break };
        let path = &after[..end];
        if !path.is_empty() && !path.contains('\n') {
            assets.entry(path.to_string()).or_insert(None);
        }
        rest = &after[end + 1..];
    }
    // assetInfo = { asset identifier = @path@  string version = "sha256:..." }
    let mut rest = text;
    while let Some(start) = rest.find("assetInfo") {
        let block = &rest[start..];
        let Some(close) = block.find('}') else { break };
        let block = &block[..close];
        let path = block.split('@').nth(1);
        let version = block.find("version").and_then(|at| block[at..].split('"').nth(1));
        if let (Some(path), Some(version)) = (path, version) {
            if version.starts_with("sha256:") {
                assets.insert(path.to_string(), Some(version.to_string()));
            }
        }
        rest = &rest[start + close..];
    }
    assets
}

/// What's known of one module: each file it served or announced, by uri, with its hash.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Module {
    pub files: BTreeMap<String, String>,
}

pub struct HardwareCache {
    dir: PathBuf,
    modules: Mutex<BTreeMap<String, Module>>,
}

/// `sha256:<hex>` → `<hex>`, refusing anything that isn't plain hex (it names a file on disk).
fn hex_of(sha256: &str) -> Option<&str> {
    let hex = sha256.strip_prefix("sha256:")?;
    (hex.len() == 64 && hex.bytes().all(|byte| byte.is_ascii_hexdigit())).then_some(hex)
}

impl HardwareCache {
    pub fn new(dir: PathBuf) -> Self {
        HardwareCache { dir, modules: Mutex::default() }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn path_of(&self, sha256: &str) -> Option<PathBuf> {
        hex_of(sha256).map(|hex| self.dir.join(hex))
    }

    /// The bytes kept under `sha256`.
    pub fn bytes(&self, sha256: &str) -> Option<Vec<u8>> {
        std::fs::read(self.path_of(sha256)?).ok()
    }

    pub fn has(&self, sha256: &str) -> bool {
        self.path_of(sha256).is_some_and(|path| path.exists())
    }

    /// A response heard on `key`: its bytes kept by hash, its name and hash remembered for the module. Returns the
    /// module's namespace and the files.File when it was a hardware_file_response.
    pub fn heard(&self, key: &str, payload: &[u8]) -> Option<(String, FileMessage)> {
        let namespace = namespace_of_key(key)?;
        let file = decode_file(payload).ok()?;
        let sha256 = file.sha256.clone()?;
        if let (Some(data), Some(path)) = (&file.data, self.path_of(&sha256)) {
            if !path.exists() {
                let _ = std::fs::create_dir_all(&self.dir);
                // written aside and renamed, so a reader never sees half a file
                let partial = path.with_extension("partial");
                if std::fs::write(&partial, data).is_ok() {
                    let _ = std::fs::rename(&partial, &path);
                }
            }
        }
        self.modules.lock().unwrap().entry(namespace.clone()).or_default().files.insert(file.uri.clone(), sha256);
        Some((namespace, file))
    }

    pub fn modules(&self) -> BTreeMap<String, Module> {
        self.modules.lock().unwrap().clone()
    }

    /// A module's file as its module answers it (data from the cache), or None when its bytes aren't here.
    pub fn response(&self, namespace: &str, uri: &str) -> Option<Vec<u8>> {
        let sha256 = self.modules.lock().unwrap().get(namespace)?.files.get(uri)?.clone();
        let data = self.bytes(&sha256)?;
        Some(encode_file(&FileMessage { ts: crate::record::now_nanos() as f64 / 1e9, uri: uri.into(), sha256: Some(sha256), data: Some(data) }))
    }

    /// The files of `namespace` a recording should hold and this cache can't give: its hardware.usda when it isn't
    /// here, else each asset the USD names whose bytes aren't. (Asked for with no hash: a hash would get a header back.)
    pub fn missing(&self, namespace: &str) -> Vec<String> {
        let module = self.modules.lock().unwrap().get(namespace).cloned().unwrap_or_default();
        let Some(usd) = module.files.get(HARDWARE_USD).and_then(|sha256| self.bytes(sha256)) else {
            return vec![HARDWARE_USD.to_string()];
        };
        usd_assets(&String::from_utf8_lossy(&usd))
            .into_iter()
            .filter(|(uri, hash)| !hash.clone().or_else(|| module.files.get(uri).cloned()).is_some_and(|sha256| self.has(&sha256)))
            .map(|(uri, _)| uri)
            .collect()
    }

    /// The namespaces `frames` could hold modules in that this cache knows nothing of.
    pub fn unknown_namespaces<'a>(&self, frames: impl IntoIterator<Item = &'a String>) -> BTreeSet<String> {
        let modules = self.modules.lock().unwrap();
        frames.into_iter().flat_map(|frame| frame_prefixes(frame)).filter(|namespace| !modules.contains_key(namespace)).collect()
    }
}

/// Every files.File a recording holds on a hardware_file_response channel, into the cache; returns how many.
pub fn load_mcap(cache: &HardwareCache, path: &Path) -> Result<usize> {
    let bytes = std::fs::read(path)?;
    let mut loaded = 0;
    for message in mcap::MessageStream::new(&bytes)? {
        let message = message?;
        let channel = &message.channel;
        let is_file = channel.metadata.get("lcm_type").is_some_and(|kind| kind == FILE_TYPE);
        let Some(topic) = channel.topic.strip_suffix("hardware_file_response") else {
            continue;
        };
        if !is_file {
            continue;
        }
        let namespace = topic.trim_matches('/');
        if cache.heard(&response_key(namespace), &message.data).is_some() {
            loaded += 1;
        }
    }
    Ok(loaded)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HASH_A: &str = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const HASH_B: &str = "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const HASH_USD: &str = "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("controller_hardware_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn usd() -> String {
        format!(
            "#usda 1.0\ndef Xform \"go2\"\n{{\n    def Mesh \"visual\" (\n        assetInfo = {{\n            asset identifier = @go2/base/body.stl@\n            string version = \"{HASH_A}\"\n        }}\n        prepend references = @go2/base/body.stl@\n    )\n    {{\n    }}\n    def Mesh \"other\" ( prepend references = @go2/head.usda@ ) {{ }}\n}}\n"
        )
    }

    /// files.File as dimos's File.py encodes it (the frontend's fileMessage.test.ts holds the same layout).
    #[test]
    fn file_reads_and_writes_dimos_s_layout() {
        let hex = |bytes: &[u8]| bytes.iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        let hash = format!("sha256:{}", "ab".repeat(32));
        let file = FileMessage { ts: 1.5, uri: "a/b.stl".into(), sha256: Some(hash.clone()), data: Some(vec![1, 2, 3]) };
        let bytes = encode_file(&file);
        assert_eq!(hex(&bytes), format!("000000000000f83f07000080612f622e73746c47007368613235363a{}010203", "6162".repeat(32)));
        assert_eq!(decode_file(&bytes).unwrap(), file);
        // data and no sha256: the plain `<ts><uri length><uri><data>`
        let plain = FileMessage { sha256: None, ..file };
        assert_eq!(hex(&encode_file(&plain)), "000000000000f83f07000000612f622e73746c010203");
        let header = FileMessage { ts: 0.0, uri: "x".into(), sha256: Some(hash), data: None };
        assert_eq!(hex(&encode_file(&header)), format!("0000000000000000010000c07847007368613235363a{}", "6162".repeat(32)));
        assert_eq!(decode_file(&encode_file(&header)).unwrap(), header);
        assert!(decode_file(&bytes[..12]).is_err());
        // an empty file is data, not a header
        let empty = FileMessage { data: Some(vec![]), ..header };
        assert_eq!(decode_file(&encode_file(&empty)).unwrap().data, Some(vec![]));
    }

    #[test]
    fn keys_namespaces_and_frame_prefixes() {
        assert_eq!(namespace_of_key("dimos/go2/lidar/hardware_file_response/files.File"), Some("go2/lidar".into()));
        assert_eq!(namespace_of_key("dimos/hardware_file_response/files.File"), Some("".into()));
        assert_eq!(namespace_of_key("dimos/go2/file_info/files.File"), None);
        assert_eq!(namespace_of_key("dimos/xhardware_file_response/files.File"), None);
        assert_eq!(request_key("go2"), "dimos/go2/hardware_file_request/files.File");
        assert_eq!(request_key(""), "dimos/hardware_file_request/files.File");
        assert_eq!(response_topic("go2/lidar"), "/go2/lidar/hardware_file_response");
        assert_eq!(frame_prefixes("a/b/link"), vec!["a/b".to_string(), "a".into(), "".into()]);
        assert_eq!(frame_prefixes("base_link"), vec!["".to_string()]);
    }

    #[test]
    fn a_usd_s_assets_with_their_hashes() {
        let assets = usd_assets(&usd());
        assert_eq!(assets.get("go2/base/body.stl"), Some(&Some(HASH_A.to_string())));
        assert_eq!(assets.get("go2/head.usda"), Some(&None));
        assert_eq!(assets.len(), 2);
    }

    #[test]
    fn responses_fill_the_cache_by_hash_and_say_what_a_recording_still_needs() {
        let cache = HardwareCache::new(temp_dir("fill"));
        assert_eq!(cache.missing("go2"), vec![HARDWARE_USD.to_string()], "nothing yet: the USD itself");
        let usd = usd().into_bytes();
        let answer = |uri: &str, sha256: &str, data: Option<Vec<u8>>| encode_file(&FileMessage { ts: 1.0, uri: uri.into(), sha256: Some(sha256.into()), data });
        assert!(cache.heard("dimos/go2/hardware_file_response/files.File", &answer(HARDWARE_USD, HASH_USD, Some(usd.clone()))).is_some());
        assert_eq!(cache.bytes(HASH_USD), Some(usd));
        assert_eq!(cache.missing("go2"), vec!["go2/base/body.stl".to_string(), "go2/head.usda".to_string()]);
        // a header only (an asker that had it): the name is remembered, nothing is stored
        cache.heard("dimos/go2/hardware_file_response/files.File", &answer("go2/head.usda", HASH_B, None));
        assert!(!cache.has(HASH_B));
        cache.heard("dimos/go2/hardware_file_response/files.File", &answer("go2/base/body.stl", HASH_A, Some(vec![9; 10])));
        assert_eq!(cache.missing("go2"), vec!["go2/head.usda".to_string()], "named (by a header) but its bytes never came");
        // what a recording writes: the module's answer, from the cache
        let written = decode_file(&cache.response("go2", "go2/base/body.stl").unwrap()).unwrap();
        assert_eq!((written.uri.as_str(), written.sha256.as_deref(), written.data), ("go2/base/body.stl", Some(HASH_A), Some(vec![9; 10])));
        assert!(cache.response("go2", "go2/head.usda").is_none());
        // a hash that isn't one never names a file
        cache.heard("dimos/go2/hardware_file_response/files.File", &answer("evil", "sha256:../../x", Some(vec![1])));
        assert!(!cache.has("sha256:../../x"));
        let frames = vec!["go2/base_link".to_string(), "spot/body".to_string()];
        assert_eq!(cache.unknown_namespaces(&frames), BTreeSet::from(["".to_string(), "spot".to_string()]));
        let _ = std::fs::remove_dir_all(cache.dir());
    }
}
