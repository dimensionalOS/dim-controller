//! Each dimos HardwareModule's root.usda and the files it names, kept on disk by the sha256 of their bytes
//! (`<dataDir>/hardware_cache`) from every hardware_file_response heard on the bus (whoever asked), so a recording can
//! hold them though the page that asked is long gone. A module answers on `<namespace>/hardware_file_response` with a
//! files.File (dimos/msgs/files/File.py), asked on `<namespace>/hardware_file_request` with a std_msgs.String naming
//! the uri; an answer with empty data is a file the module can't provide.
//! A recording's start writes each known module's files into it from here and asks for what's missing; a recording
//! read back (`load_mcap`) fills the cache from its files.File channels, so a replay draws the hardware too.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use anyhow::Result;
use sha2::{Digest, Sha256};

/// the name every HardwareModule serves its USD as
pub const HARDWARE_USD: &str = "root.usda";
pub const FILE_TYPE: &str = "files.File";
/// every module's answers, at any depth (zenoh's `**` also matches none: the top level's)
pub const RESPONSES: &str = "dimos/**/hardware_file_response/files.File";

pub const REQUEST_TYPE: &str = "std_msgs.String";

/// files.File as dimos/msgs/files/File.py writes it: `<f64 ts><u32 uri length><uri><data: the rest>`, little-endian (read with asks::decode_file).
pub fn encode_file(ts: f64, uri: &str, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + uri.len() + data.len());
    out.extend_from_slice(&ts.to_le_bytes());
    out.extend_from_slice(&(uri.len() as u32).to_le_bytes());
    out.extend_from_slice(uri.as_bytes());
    out.extend_from_slice(data);
    out
}

/// `dimos/go2/lidar/hardware_file_response/files.File` → go2/lidar, the top level's → "", anything else → None.
pub fn namespace_of_key(key: &str) -> Option<String> {
    let rest = key.strip_prefix("dimos/")?.strip_suffix("hardware_file_response/files.File")?;
    if rest.is_empty() {
        return Some(String::new());
    }
    Some(rest.strip_suffix('/')?.to_string())
}

fn under(namespace: &str, name: &str, kind: &str) -> String {
    if namespace.is_empty() { format!("dimos/{name}/{kind}") } else { format!("dimos/{namespace}/{name}/{kind}") }
}

/// where the module in `namespace` takes requests ("" = the top level): a std_msgs.String naming the uri
pub fn request_key(namespace: &str) -> String {
    under(namespace, "hardware_file_request", REQUEST_TYPE)
}

pub fn response_key(namespace: &str) -> String {
    under(namespace, "hardware_file_response", FILE_TYPE)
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

/// Every asset a USD layer names (`@path@`), with the hash its `assetInfo` gives it when that names one file (`string version = "sha256:<hex>"`).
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
            if hex_of(version).is_some() {
                assets.insert(path.to_string(), Some(version.to_string()));
            }
        }
        rest = &rest[start + close..];
    }
    assets
}

/// What's known of one module: each file it served, by uri, with the sha256 of its bytes.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Module {
    pub files: BTreeMap<String, String>,
}

pub struct HardwareCache {
    dir: PathBuf,
    modules: Mutex<BTreeMap<String, Module>>,
}

/// `sha256:<hex>` of the bytes, as an assetInfo version names one file
pub fn sha256_of(bytes: &[u8]) -> String {
    format!("sha256:{}", Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect::<String>())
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

    /// A response heard on `key`: its bytes kept by their sha256, its name and that hash remembered for the module.
    /// Returns the module's namespace and the file's uri when it was a hardware_file_response with data (empty data: the module can't provide it, never kept).
    pub fn heard(&self, key: &str, payload: &[u8]) -> Option<(String, String)> {
        let namespace = namespace_of_key(key)?;
        let (uri, data) = crate::asks::decode_file(payload)?;
        if data.is_empty() {
            return None;
        }
        let sha256 = sha256_of(data);
        if let Some(path) = self.path_of(&sha256) {
            if !path.exists() {
                let _ = std::fs::create_dir_all(&self.dir);
                // written aside and renamed, so a reader never sees half a file
                let partial = path.with_extension("partial");
                if std::fs::write(&partial, data).is_ok() {
                    let _ = std::fs::rename(&partial, &path);
                }
            }
        }
        self.modules.lock().unwrap().entry(namespace.clone()).or_default().files.insert(uri.clone(), sha256);
        Some((namespace, uri))
    }

    pub fn modules(&self) -> BTreeMap<String, Module> {
        self.modules.lock().unwrap().clone()
    }

    /// A module's file as its module answers it (data from the cache), or None when its bytes aren't here.
    pub fn response(&self, namespace: &str, uri: &str) -> Option<Vec<u8>> {
        let sha256 = self.modules.lock().unwrap().get(namespace)?.files.get(uri)?.clone();
        let data = self.bytes(&sha256)?;
        Some(encode_file(crate::record::now_nanos() as f64 / 1e9, uri, &data))
    }

    /// The files of `namespace` a recording should hold and this cache can't give: its root.usda when it isn't
    /// here, else each asset the USD names whose bytes aren't (by its declared hash, else the hash of what was served).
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

    const BODY: &[u8] = &[9; 10];

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("controller_hardware_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn usd() -> String {
        let hash_a = sha256_of(BODY);
        format!(
            "#usda 1.0\ndef Xform \"go2\"\n{{\n    def Mesh \"visual\" (\n        assetInfo = {{\n            asset identifier = @files/go2/base/body.stl@\n            string version = \"{hash_a}\"\n        }}\n        prepend references = @files/go2/base/body.stl@\n    )\n    {{\n    }}\n    def Mesh \"other\" ( prepend references = @files/go2/head.usda@ ) {{ }}\n}}\n"
        )
    }

    /// files.File and the request's std_msgs.String as dimos main's File.py and String.py encode them.
    #[test]
    fn file_and_request_are_dimos_s_bytes() {
        let hex = |bytes: &[u8]| bytes.iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        let file = encode_file(1.5, "meshes/base.obj", &[1, 2, 3]);
        assert_eq!(hex(&file), "000000000000f83f0f0000006d65736865732f626173652e6f626a010203");
        assert_eq!(crate::asks::decode_file(&file), Some(("meshes/base.obj".to_string(), &[1u8, 2, 3][..])));
        assert_eq!(hex(&encode_file(1.5, HARDWARE_USD, &[])), "000000000000f83f09000000726f6f742e75736461", "can't provide: empty data");
        assert_eq!(hex(&crate::asks::encode_string(HARDWARE_USD)), "21bf37099b9d5e150000000a726f6f742e7573646100");
        assert_eq!(crate::asks::decode_string(&crate::asks::encode_string("files/go2/base/body.stl")), Some("files/go2/base/body.stl".to_string()));
        assert!(crate::asks::decode_file(&file[..11]).is_none());
        assert_eq!(sha256_of(b"abc"), "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn keys_namespaces_and_frame_prefixes() {
        assert_eq!(namespace_of_key("dimos/go2/lidar/hardware_file_response/files.File"), Some("go2/lidar".into()));
        assert_eq!(namespace_of_key("dimos/hardware_file_response/files.File"), Some("".into()));
        assert_eq!(namespace_of_key("dimos/go2/file_info/files.File"), None);
        assert_eq!(namespace_of_key("dimos/xhardware_file_response/files.File"), None);
        assert_eq!(request_key("go2"), "dimos/go2/hardware_file_request/std_msgs.String");
        assert_eq!(request_key(""), "dimos/hardware_file_request/std_msgs.String");
        assert_eq!(response_key("go2"), "dimos/go2/hardware_file_response/files.File");
        assert_eq!(response_topic("go2/lidar"), "/go2/lidar/hardware_file_response");
        assert_eq!(frame_prefixes("a/b/link"), vec!["a/b".to_string(), "a".into(), "".into()]);
        assert_eq!(frame_prefixes("base_link"), vec!["".to_string()]);
    }

    #[test]
    fn a_usd_s_assets_with_their_hashes() {
        let assets = usd_assets(&usd());
        assert_eq!(assets.get("files/go2/base/body.stl"), Some(&Some(sha256_of(BODY))));
        assert_eq!(assets.get("files/go2/head.usda"), Some(&None));
        assert_eq!(assets.len(), 2);
    }

    #[test]
    fn responses_fill_the_cache_by_hash_and_say_what_a_recording_still_needs() {
        let cache = HardwareCache::new(temp_dir("fill"));
        assert_eq!(cache.missing("go2"), vec![HARDWARE_USD.to_string()], "nothing yet: the USD itself");
        let usd = usd().into_bytes();
        let answer = |uri: &str, data: &[u8]| encode_file(1.0, uri, data);
        assert!(cache.heard("dimos/go2/hardware_file_response/files.File", &answer(HARDWARE_USD, &usd)).is_some());
        assert_eq!(cache.bytes(&sha256_of(&usd)), Some(usd), "kept by the hash of its bytes");
        assert_eq!(cache.missing("go2"), vec!["files/go2/base/body.stl".to_string(), "files/go2/head.usda".to_string()]);
        // empty data (can't provide it): nothing remembered or stored
        assert!(cache.heard("dimos/go2/hardware_file_response/files.File", &answer("files/go2/head.usda", &[])).is_none());
        assert!(!cache.modules()["go2"].files.contains_key("files/go2/head.usda"));
        assert!(!cache.has(&sha256_of(&[])));
        cache.heard("dimos/go2/hardware_file_response/files.File", &answer("files/go2/base/body.stl", BODY));
        assert_eq!(cache.missing("go2"), vec!["files/go2/head.usda".to_string()], "its bytes never came");
        // what a recording writes: the module's answer, from the cache
        let written = cache.response("go2", "files/go2/base/body.stl").unwrap();
        assert_eq!(crate::asks::decode_file(&written), Some(("files/go2/base/body.stl".to_string(), BODY)));
        assert!(cache.response("go2", "files/go2/head.usda").is_none());
        // a hash that isn't one never names a file
        assert!(!cache.has("sha256:../../x"));
        let frames = vec!["go2/base_link".to_string(), "spot/body".to_string()];
        assert_eq!(cache.unknown_namespaces(&frames), BTreeSet::from(["".to_string(), "spot".to_string()]));
        let _ = std::fs::remove_dir_all(cache.dir());
    }
}
