//! index.html with the answers the page starts from in it, as JSON (`<script type="application/json" id="startup">`,
//! first in `<head>`), so a phone gets them in the one request it already makes instead of a round trip each: this
//! server's settings, action buttons, annotations and snapshots, and from Desktop on this machine (loopback) what runs
//! (without its launch log, which the page doesn't read), dimos's info, the running modules' RPCs and each running
//! blueprint's modules. They're asked all at once; one
//! that fails is left out and the page asks for it itself (frontend/src/core/earlyFetch.ts). The only bounds are the page
//! request's own (the browser dropping it drops these asks) and desktop.rs's on reaching Desktop. The service worker's
//! copy of the page asks with `x-controller-shell` and gets the file as it is: answers in it would be stale.
use crate::api::Api;
use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use futures_util::future::join_all;
use serde_json::{Map, Value};
use std::path::Path;

/// Desktop paths asked for at once (what runs is asked for first of all: the running blueprints' modules follow it)
const DESKTOP: [&str; 2] = ["gateways/dimos/info", "gateways/dimos/active/modules"];
const ACTIVE: &str = "gateways/dimos/active";

pub async fn index(frontend: &Path, State(api): State<Api>, headers: HeaderMap) -> Response {
    let Ok(html) = tokio::fs::read_to_string(frontend.join("index.html")).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let html = if headers.contains_key("x-controller-shell") {
        html
    } else {
        let answers = answers(&api).await;
        // `</` can't close the script early
        let json = Value::Object(answers).to_string().replace("</", "<\\/");
        html.replacen("<head>", &format!("<head>\n<script type=\"application/json\" id=\"startup\">{json}</script>"), 1)
    };
    ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response()
}

async fn answers(api: &Api) -> Map<String, Value> {
    let mut answers = Map::new();
    answers.insert("api/settings".into(), Value::Object(api.settings.all()));
    answers.insert("api/action_buttons".into(), crate::action_buttons::listing());
    answers.insert("api/annotations".into(), serde_json::json!({ "annotations": api.annotations.list() }));
    answers.insert("api/snapshots".into(), serde_json::json!({ "snapshots": crate::snapshots::list_in(&api.snapshots) }));
    let base = api.desktop_url.as_str();
    if base.is_empty() {
        return answers;
    }
    let get = |path: String| async move { (crate::desktop::get(base, &format!("/{path}")).await.ok(), path) };
    // what runs, then each running blueprint's modules (frontend/src/core/runs.ts asks for each), alongside the rest
    let running = async {
        let (active, _) = get(ACTIVE.to_string()).await;
        let Some(active) = active else {
            return Vec::new();
        };
        let mut names: Vec<&str> = Vec::new();
        if active["running"].as_bool() == Some(true) {
            names.extend(active["blueprint"].as_str());
        }
        if active["launch"]["phase"].as_str() == Some("running") {
            names.extend(active["launch"]["blueprint"].as_str());
        }
        names.dedup();
        let paths = names.iter().map(|name| format!("gateways/dimos/catalog/blueprints/{}?fields=modules", encode_component(name)));
        let mut asked = join_all(paths.map(get)).await;
        let mut active = active;
        // the launch's log: the page never reads it, and it's most of the answer
        if let Some(launch) = active.get_mut("launch").and_then(Value::as_object_mut) {
            launch.remove("output");
        }
        asked.push((Some(active), ACTIVE.to_string()));
        asked
    };
    let (rest, running) = futures_util::future::join(join_all(DESKTOP.map(|path| get(path.to_string()))), running).await;
    for (answer, path) in rest.into_iter().chain(running) {
        if let Some(value) = answer {
            answers.insert(format!("../../{path}"), value);
        }
    }
    answers
}

/// JavaScript's encodeURIComponent, so a key is the URL the page asks for
fn encode_component(text: &str) -> String {
    text.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => (byte as char).to_string(),
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_like_the_page() {
        assert_eq!(encode_component("unitree-go2-basic"), "unitree-go2-basic");
        assert_eq!(encode_component("a b/c"), "a%20b%2Fc");
    }
}
