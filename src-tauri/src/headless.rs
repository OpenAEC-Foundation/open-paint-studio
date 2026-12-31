//! The session without a window of paint-cli (src/bin): the one of the Blueprint, with `file.new` as the app does it. Only
//! paint-cli has it, so the app itself does not carry the engine of the module (V8).
use openaec_command::{Folders, Front, Host, Undone};
use openaec_paint_studio_lib::tool::{commands, APP};
use openaec_session::{Module, Session};
use serde_json::{Map, Value};
use std::sync::{Arc, Mutex};

/// What `file.new` with a name, size or background is in the module: a command only the module knows, on the empty drawing
/// the session starts with. Its parameters are those of `file.new` without `discard`.
pub const NEW_CANVAS: &str = "canvas.new";

/// The session without a window (src/bin): the one of the Blueprint, but `file.new` makes the drawing it is asked for, as in
/// the app. The session itself only starts an empty one. This way it is still one step: saved, nothing to take back, and
/// with unsaved work it asks for `discard` first.
pub fn session(module: Box<dyn Module>, folders: Folders, file: Option<&str>) -> Result<Box<dyn Host>, String> {
    let asked = Asked::default();
    let module = Box::new(NewCanvas { module, asked: asked.clone() });
    Ok(Box::new(Headless { session: Session::new(APP, commands(), module, folders, file)?, asked }))
}

/// What `file.new` asked for, until the session starts the empty drawing.
type Asked = Arc<Mutex<Option<Value>>>;

struct NewCanvas {
    module: Box<dyn Module>,
    asked: Asked,
}

impl Module for NewCanvas {
    fn create(&mut self) -> Result<(), String> {
        self.module.create()?;
        let asked = self.asked.lock().map_err(|e| e.to_string())?.take();
        asked.map_or(Ok(()), |params| self.module.run(NEW_CANVAS, &params, &Folders::default()).map(|_| ()))
    }

    fn open(&mut self, text: &str, kind: &str) -> Result<(), String> {
        self.module.open(text, kind)
    }

    fn write(&mut self, kind: &str) -> Result<String, String> {
        self.module.write(kind)
    }

    fn run(&mut self, id: &str, params: &Value, folders: &Folders) -> Result<Value, String> {
        self.module.run(id, params, folders)
    }

    fn separate(&self) -> Vec<String> {
        self.module.separate()
    }
}

struct Headless {
    session: Session,
    asked: Asked,
}

impl Host for Headless {
    fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
        let canvas: Map<String, Value> = params.as_object().into_iter().flatten().filter(|(name, _)| *name != "discard").map(|(name, value)| (name.clone(), value.clone())).collect();
        if id == "file.new" && !canvas.is_empty() {
            *self.asked.lock().map_err(|e| e.to_string())? = Some(Value::Object(canvas));
        }
        let done = self.session.execute(id, params);
        // When the session did not start a drawing, such as with unsaved work, it is not for the next one.
        self.asked.lock().map_err(|e| e.to_string())?.take();
        done
    }

    fn caller(&mut self, caller: Option<&str>) {
        self.session.caller(caller)
    }

    fn front(&self) -> Front {
        self.session.front()
    }

    fn kept(&self) -> Vec<Value> {
        self.session.kept()
    }

    fn gave(&mut self, taken: &[bool]) {
        self.session.gave(taken)
    }

    fn save_all(&mut self) {
        self.session.save_all()
    }

    fn allow(&mut self, folders: Folders) {
        self.session.allow(folders)
    }

    fn run_all(&mut self, calls: &[(&str, &Value)]) -> Option<Result<Vec<Value>, Undone>> {
        self.session.run_all(calls)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A module with only a name, a size and a number of objects, as text.
    #[derive(Default)]
    struct Fake(Value);

    impl Module for Fake {
        fn create(&mut self) -> Result<(), String> {
            self.0 = json!({ "name": "Untitled", "width": 1200, "height": 800, "objects": 0 });
            Ok(())
        }

        fn open(&mut self, text: &str, _kind: &str) -> Result<(), String> {
            self.0 = serde_json::from_str(text).map_err(|e| e.to_string())?;
            Ok(())
        }

        fn write(&mut self, _kind: &str) -> Result<String, String> {
            Ok(self.0.to_string())
        }

        fn run(&mut self, id: &str, params: &Value, _folders: &Folders) -> Result<Value, String> {
            match id {
                NEW_CANVAS if params["width"].as_u64().is_some_and(|w| w > 4096) => Err("width is at most 4096.".into()),
                NEW_CANVAS => {
                    for (name, value) in params.as_object().into_iter().flatten() {
                        self.0[name] = value.clone();
                    }
                    Ok(Value::Null)
                }
                "draw.shapes" => {
                    self.0["objects"] = json!(self.0["objects"].as_u64().unwrap_or(0) + 1);
                    Ok(Value::Null)
                }
                "document.inspect" => Ok(self.0.clone()),
                _ => Err(format!("no {id}")),
            }
        }
    }

    fn headless() -> Box<dyn Host> {
        session(Box::new(Fake::default()), Folders::everywhere(), None).unwrap()
    }

    fn inspect(host: &mut Box<dyn Host>) -> Value {
        host.execute("document.inspect", &json!({})).unwrap()
    }

    #[test]
    fn file_new_makes_the_drawing_it_is_asked_for_in_one_step() {
        let mut host = headless();
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        host.execute("file.new", &json!({ "name": "Plan", "width": 300, "height": 200, "background": "transparent" })).unwrap();
        let now = inspect(&mut host);
        assert_eq!((&now["name"], &now["width"], &now["height"], &now["background"]), (&json!("Plan"), &json!(300), &json!(200), &json!("transparent")));
        // As in the app: a new drawing is saved, has nothing to take back, and comes next to the drawing that was there.
        assert!(!host.front().unsaved);
        assert_eq!(host.execute("edit.undo", &json!({})).unwrap_err(), "There is nothing to take back.");
        assert_eq!(now["documents"].as_array().map(Vec::len), Some(2));
    }

    #[test]
    fn what_file_new_asked_for_is_only_for_that_drawing() {
        let mut host = headless();
        host.execute("file.new", &json!({})).unwrap();
        assert_eq!(inspect(&mut host)["width"], 1200);
        host.execute("file.new", &json!({ "width": 300 })).unwrap();
        assert_eq!(inspect(&mut host)["width"], 300);
        // Closing the last drawing starts an empty one, not the one asked for before.
        while host.kept().len() > 1 {
            host.execute("file.close", &json!({ "discard": true })).unwrap();
        }
        host.execute("file.close", &json!({ "discard": true })).unwrap();
        assert_eq!(inspect(&mut host)["width"], 1200);
    }

    #[test]
    fn a_wrong_file_new_changes_nothing() {
        let mut host = headless();
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        assert!(host.execute("file.new", &json!({ "width": 5000 })).is_err());
        let now = inspect(&mut host);
        assert_eq!((&now["objects"], &now["width"]), (&json!(1), &json!(1200)));
        host.execute("file.new", &json!({})).unwrap();
        assert_eq!(inspect(&mut host)["width"], 1200);
    }
}
