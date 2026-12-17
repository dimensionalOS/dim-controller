//! viser's manipulation workflow for the arm mode's 3D view, the backend's part: the target and the plan every open page
//! shows (the pages call the planner, dimos's ManipulationModule, themselves: frontend/src/core/planner.ts). A new
//! target, plan or preview reaches every open page as an event.
use std::sync::Mutex;

use serde_json::{json, Value};

#[derive(Default)]
pub struct Manipulation {
    /// the last plan a page made: its id (what Execute runs) and the trajectory the pages preview
    plan: Mutex<Option<Value>>,
    /// the target the pages show as the ghost arm: {group, mode, joints?, pose?}
    target: Mutex<Option<Value>>,
}

impl Manipulation {
    /// The target and plan the pages share.
    pub fn status(&self) -> Value {
        json!({ "target": self.target(), "plan": self.plan() })
    }

    pub fn set_target(&self, target: Option<Value>) {
        *self.target.lock().unwrap() = target;
    }

    pub fn target(&self) -> Option<Value> {
        self.target.lock().unwrap().clone()
    }

    pub fn set_plan(&self, plan: Option<Value>) {
        *self.plan.lock().unwrap() = plan;
    }

    pub fn plan(&self) -> Option<Value> {
        self.plan.lock().unwrap().clone()
    }
}

/// A target as the server keeps it, viser's panel state: `{groups: [id], joints?: {name: rad}, poses?: {group:
/// {position, orientation, frame}}, source: joints | cartesian (what was edited last), preset?}`. The older
/// one-group shape (`{mode, group, joints | pose}`) is read too.
pub fn normalize_target(body: &Value) -> Option<Value> {
    let groups = match &body["groups"] {
        Value::Array(groups) if !groups.is_empty() => Value::Array(groups.clone()),
        _ => json!([body["group"].as_str().unwrap_or("manipulator")]),
    };
    let mut poses = body["poses"].as_object().cloned().unwrap_or_default();
    if body["pose"].is_object() {
        poses.insert(groups[0].as_str().unwrap_or("manipulator").to_string(), body["pose"].clone());
    }
    let joints = body["joints"].as_object().cloned().unwrap_or_default();
    if joints.is_empty() && poses.is_empty() {
        return None;
    }
    let source = match body["source"].as_str() {
        Some(source) => source,
        None if body["mode"] == "cartesian" || joints.is_empty() => "cartesian",
        None => "joints",
    };
    let mut target = json!({ "groups": groups, "joints": joints, "poses": poses, "source": source });
    if let Some(preset) = body["preset"].as_str() {
        target["preset"] = json!(preset);
    }
    Some(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_old_and_multi_group_targets() {
        // the older one-group body: a pose is the group's, and the edit was cartesian
        let old = normalize_target(&json!({ "mode": "cartesian", "group": "arm", "pose": { "position": [0.1, 0.2, 0.3], "orientation": [0, 0, 0, 1] } })).unwrap();
        assert_eq!(old["groups"], json!(["arm"]));
        assert_eq!(old["poses"]["arm"]["position"], json!([0.1, 0.2, 0.3]));
        assert_eq!(old["source"], "cartesian");
        let joints = normalize_target(&json!({ "mode": "joint", "joints": { "joint1": 0.5 } })).unwrap();
        assert_eq!(joints["groups"], json!(["manipulator"]));
        assert_eq!(joints["source"], "joints");
        // viser's shape: several groups, joints for all, a pose per group with a tip
        let both = normalize_target(&json!({ "groups": ["left", "right"], "joints": { "l1": 0.1, "r1": 0.2 }, "poses": { "left": {}, "right": {} }, "source": "cartesian", "preset": "home" })).unwrap();
        assert_eq!(both["groups"], json!(["left", "right"]));
        assert_eq!(both["source"], "cartesian");
        assert_eq!(both["preset"], "home");
        assert!(normalize_target(&json!({ "groups": ["left"] })).is_none());
    }
}
