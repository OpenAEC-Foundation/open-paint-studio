//! The session without a window of paint-cli (src/bin): the one of the Blueprint, with `file.new` as the app does it. Only
//! paint-cli has it, so the app itself does not carry the engine of the module (V8).
use openaec_command::{Folders, Front, Host, Undone};
use openaec_paint_studio_lib::tool::{commands, APP};
use openaec_session::{file, Module, Session, IFCX};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

/// What `file.new` with a name, size or background is in the module: a command only the module knows, on the empty drawing
/// the session starts with. Its parameters are those of `file.new` without `discard`.
pub const NEW_CANVAS: &str = "canvas.new";
/// The next write of the module is for a file: with the picture of the whole, made when needed (src/module/commands.ts).
pub const FOR_FILE: &str = "canvas.forFile";
/// The name of the file the module opens next: an image is named after it, as in the app.
pub const OPENING: &str = "canvas.opening";
/// The attribute of the picture of the whole in an `.ifcx` of Paint.
const PICTURE: &str = "openaec::paint::rasterImage";
/// How the session says that someone else changed the same place in the file (openaec-session, `save`).
const CLASH: &str = "(overwrite: true replaces what is there now.)";

/// The session without a window (src/bin): the one of the Blueprint, but `file.new` makes the drawing it is asked for, as in
/// the app. The session itself only starts an empty one. This way it is still one step: saved, nothing to take back, and
/// with unsaved work it asks for `discard` first.
///
/// The session writes the text of the drawing after every step, for undo, and only sometimes for a file. Rendering the
/// picture of the whole costs seconds for a photo, so only a write for a file has a new one: when `file.save`,
/// `file.saveAs` or saving everything before the server stops writes it.
pub fn session(module: Box<dyn Module>, folders: Folders, file: Option<&str>) -> Result<Box<dyn Host>, String> {
    let asked = Asked::default();
    asked.lock().map_err(|e| e.to_string())?.name = file.and_then(name);
    let module = Box::new(Paint { module, asked: asked.clone() });
    let session = Session::new(APP, commands(), module, folders, file);
    asked.lock().map_err(|e| e.to_string())?.clear();
    Ok(Box::new(Headless { session: session?, asked }))
}

/// What the session of paint-cli tells the module, besides the commands of the kit. Each is for one command, and gone after it.
#[derive(Default)]
struct Told {
    /// What `file.new` asked for, until the session starts the empty drawing.
    canvas: Option<Value>,
    picture: Picture,
    /// The name of the file `file.open` opens.
    name: Option<String>,
}

impl Told {
    fn clear(&mut self) {
        *self = Self::default();
    }
}

/// What the picture of the whole in the text of the module is.
#[derive(Default, Clone, PartialEq, Debug)]
enum Picture {
    /// A step, for undo: the one of the file while that is still right, or none. Nothing is rendered.
    #[default]
    Step,
    /// For a file: the right one, rendered when needed.
    File,
    /// For a file in which someone else drew too: the one that is in it now. The picture always differs when two people
    /// drew; it follows from the drawing, so it is no reason to refuse (as the app does it, src/project.ts).
    AsIn(PathBuf),
}

type Asked = Arc<Mutex<Told>>;

/// The file name without its extension, as the app names an image it opens.
fn name(path: &str) -> Option<String> {
    Path::new(path).file_stem().map(|stem| stem.to_string_lossy().into_owned()).filter(|stem| !stem.is_empty())
}

struct Paint {
    module: Box<dyn Module>,
    asked: Asked,
}

impl Paint {
    fn told(&self) -> Result<MutexGuard<'_, Told>, String> {
        self.asked.lock().map_err(|e| e.to_string())
    }
}

impl Module for Paint {
    fn create(&mut self) -> Result<(), String> {
        self.module.create()?;
        let asked = self.told()?.canvas.take();
        asked.map_or(Ok(()), |params| self.module.run(NEW_CANVAS, &params, &Folders::default()).map(|_| ()))
    }

    fn open(&mut self, text: &str, kind: &str) -> Result<(), String> {
        // Only for the first open: the file. Others, such as putting back what was there, have no name.
        let name = self.told()?.name.take();
        if let Some(name) = name {
            self.module.run(OPENING, &json!({ "name": name }), &Folders::default())?;
        }
        self.module.open(text, kind)
    }

    fn write(&mut self, kind: &str) -> Result<String, String> {
        let picture = self.told()?.picture.clone();
        match picture {
            Picture::File if kind == IFCX => {
                self.module.run(FOR_FILE, &json!({}), &Folders::default())?;
                self.module.write(kind)
            }
            Picture::AsIn(path) if kind == IFCX => as_in(&self.module.write(kind)?, &path),
            _ => self.module.write(kind),
        }
    }

    fn run(&mut self, id: &str, params: &Value, folders: &Folders) -> Result<Value, String> {
        self.module.run(id, params, folders)
    }

    fn separate(&self) -> Vec<String> {
        self.module.separate()
    }
}

/// `ours` with the picture of the whole that is in the file at `path` now, or without one when it has none.
fn as_in(ours: &str, path: &Path) -> Result<String, String> {
    let there = file::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let there: Value = serde_json::from_str(file::plain(&there)).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut ours: Value = serde_json::from_str(ours).map_err(|e| e.to_string())?;
    let picture = |node: &Value| node["attributes"].get(PICTURE).is_some_and(|value| !value.is_null());
    let theirs = there["data"].as_array().and_then(|nodes| nodes.iter().find(|node| picture(node))).map(|node| json!({ "path": node["path"], "attributes": { PICTURE: node["attributes"][PICTURE] } }));
    if let Some(nodes) = ours["data"].as_array_mut() {
        nodes.retain(|node| !picture(node));
        if let Some(theirs) = theirs {
            nodes.insert(0, theirs);
        }
    }
    Ok(ours.to_string())
}

struct Headless {
    session: Session,
    asked: Asked,
}

impl Headless {
    fn tell(&self, change: impl FnOnce(&mut Told)) -> Result<(), String> {
        change(&mut *self.asked.lock().map_err(|e| e.to_string())?);
        Ok(())
    }
}

impl Host for Headless {
    fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
        let canvas: Map<String, Value> = params.as_object().into_iter().flatten().filter(|(name, _)| *name != "discard").map(|(name, value)| (name.clone(), value.clone())).collect();
        let saving = matches!(id, "file.save" | "file.saveAs");
        self.tell(|told| {
            if id == "file.new" && !canvas.is_empty() {
                told.canvas = Some(Value::Object(canvas));
            }
            if id == "file.open" {
                told.name = params["path"].as_str().and_then(name);
            }
            if saving {
                told.picture = Picture::File;
            }
        })?;
        let mut done = self.session.execute(id, params);
        // Someone else drew in the file too: then only the picture of the whole is in the way (see Picture::AsIn).
        let path = self.session.front().path;
        if let (true, Err(why), Some(path)) = (saving, &done, path) {
            if why.ends_with(CLASH) {
                self.tell(|told| told.picture = Picture::AsIn(path))?;
                done = self.session.execute(id, params);
            }
        }
        // What was asked is for this command only, also when the session did not get to it, such as with unsaved work.
        self.tell(Told::clear)?;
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
        // Every document in its own file: with the picture of the whole.
        if self.tell(|told| told.picture = Picture::File).is_ok() {
            self.session.save_all();
        }
        _ = self.tell(Told::clear);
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

    /// A module with only a name, a size and a number of objects, written as an `.ifcx` with a picture of the whole as Paint
    /// writes it: the one of the opened file while the drawing is that one, a new one only for a file.
    #[derive(Default)]
    struct Fake {
        doc: Value,
        /// The drawing of the opened file, and its picture.
        opened: Option<(Value, Value)>,
        for_file: bool,
        name: Option<String>,
        renders: Arc<Mutex<usize>>,
    }

    impl Fake {
        fn text(&self, picture: Option<Value>) -> String {
            let mut data = vec![json!({ "path": "drawing", "attributes": { "fake::drawing": self.doc } })];
            data.extend(picture.map(|uri| json!({ "path": "picture", "attributes": { PICTURE: { "uri": uri } } })));
            json!({ "header": { "id": "fake", "ifcxVersion": "ifcx_alpha" }, "imports": [], "schemas": {}, "data": data }).to_string()
        }
    }

    impl Module for Fake {
        fn create(&mut self) -> Result<(), String> {
            self.doc = json!({ "name": "Untitled", "width": 1200, "height": 800, "objects": 0 });
            self.opened = None;
            Ok(())
        }

        fn open(&mut self, text: &str, kind: &str) -> Result<(), String> {
            let name = self.name.take();
            if kind == "png" {
                self.doc = json!({ "name": name.unwrap_or("Untitled".into()), "width": 4, "height": 3, "objects": 1 });
                return Ok(());
            }
            let file: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
            let node = |path: &str| file["data"].as_array().into_iter().flatten().find(|n| n["path"] == path).cloned();
            self.doc = node("drawing").ok_or("no drawing")?["attributes"]["fake::drawing"].clone();
            if let Some(picture) = node("picture") {
                self.opened = Some((self.doc.clone(), picture["attributes"][PICTURE]["uri"].clone()));
            }
            Ok(())
        }

        fn write(&mut self, _kind: &str) -> Result<String, String> {
            let for_file = std::mem::take(&mut self.for_file);
            let opened = self.opened.as_ref().filter(|(doc, _)| *doc == self.doc).map(|(_, uri)| uri.clone());
            let picture = opened.or_else(|| for_file.then(|| {
                *self.renders.lock().unwrap() += 1;
                json!(format!("picture of {} objects", self.doc["objects"]))
            }));
            Ok(self.text(picture))
        }

        fn run(&mut self, id: &str, params: &Value, _folders: &Folders) -> Result<Value, String> {
            match id {
                NEW_CANVAS if params["width"].as_u64().is_some_and(|w| w > 4096) => Err("width is at most 4096.".into()),
                NEW_CANVAS => {
                    for (name, value) in params.as_object().into_iter().flatten() {
                        self.doc[name] = value.clone();
                    }
                    Ok(Value::Null)
                }
                FOR_FILE => {
                    self.for_file = true;
                    Ok(Value::Null)
                }
                OPENING => {
                    self.name = params["name"].as_str().map(String::from);
                    Ok(Value::Null)
                }
                "draw.shapes" => {
                    self.doc["objects"] = json!(self.doc["objects"].as_u64().unwrap_or(0) + 1);
                    Ok(Value::Null)
                }
                "document.inspect" => Ok(self.doc.clone()),
                _ => Err(format!("no {id}")),
            }
        }
    }

    fn headless() -> Box<dyn Host> {
        session(Box::new(Fake::default()), Folders::everywhere(), None).unwrap()
    }

    fn counting() -> (Box<dyn Host>, Arc<Mutex<usize>>) {
        let renders = Arc::new(Mutex::new(0));
        (session(Box::new(Fake { renders: renders.clone(), ..Fake::default() }), Folders::everywhere(), None).unwrap(), renders)
    }

    fn inspect(host: &mut Box<dyn Host>) -> Value {
        host.execute("document.inspect", &json!({})).unwrap()
    }

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("paint-headless-{name}-{}", std::process::id()));
        _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    fn picture(path: &Path) -> Value {
        let text: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        text["data"].as_array().unwrap().iter().find(|n| n["attributes"].get(PICTURE).is_some()).map_or(Value::Null, |n| n["attributes"][PICTURE]["uri"].clone())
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

    #[test]
    fn only_saving_renders_the_picture_of_the_whole() {
        let (mut host, renders) = counting();
        let folder = folder("picture");
        let path = folder.join("plan.ifcx");
        let at = json!({ "path": path });
        for _ in 0..3 {
            host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        }
        assert_eq!(*renders.lock().unwrap(), 0, "a step for undo renders nothing");
        host.execute("file.saveAs", &at).unwrap();
        assert_eq!((*renders.lock().unwrap(), picture(&path)), (1, json!("picture of 3 objects")));
        // Saved: the step the session keeps did not change, so nothing is unsaved, also after undo and redo.
        assert!(!host.front().unsaved);
        host.execute("edit.undo", &json!({})).unwrap();
        assert!(host.front().unsaved);
        host.execute("edit.redo", &json!({})).unwrap();
        assert!(!host.front().unsaved);
        // Opened: the picture of the file comes along, nothing is rendered, and saving unchanged changes not one byte.
        let before = std::fs::read(&path).unwrap();
        host.execute("file.open", &at).unwrap();
        host.execute("file.save", &json!({})).unwrap();
        assert_eq!((*renders.lock().unwrap(), std::fs::read(&path).unwrap()), (1, before));
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        assert_eq!(*renders.lock().unwrap(), 1);
        host.execute("file.save", &json!({})).unwrap();
        assert_eq!((*renders.lock().unwrap(), picture(&path)), (2, json!("picture of 4 objects")));
        // What saves every document before the server stops writes the picture as well.
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        host.save_all();
        assert_eq!((*renders.lock().unwrap(), picture(&path)), (3, json!("picture of 5 objects")));
        // A failed save leaves nothing behind for the next step.
        assert!(host.execute("file.saveAs", &json!({})).is_err());
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        assert_eq!(*renders.lock().unwrap(), 3);
        _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn when_someone_else_drew_too_the_picture_of_the_file_stays() {
        let (mut host, _) = counting();
        let folder = folder("clash");
        let path = folder.join("plan.ifcx");
        let at = json!({ "path": path });
        host.execute("file.saveAs", &at).unwrap();
        // Someone else draws in the file: another object, and so another picture.
        let mut file: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let nodes = file["data"].as_array_mut().unwrap();
        nodes.push(json!({ "path": "other", "attributes": { "fake::object": 1 } }));
        for node in nodes.iter_mut().filter(|n| n["attributes"].get(PICTURE).is_some()) {
            node["attributes"][PICTURE]["uri"] = json!("their picture");
        }
        std::fs::write(&path, file.to_string()).unwrap();
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        let saved = host.execute("file.save", &json!({})).unwrap();
        assert!(saved["merged"].is_string(), "{saved}");
        let after: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let has = |path: &str| after["data"].as_array().unwrap().iter().any(|n| n["path"] == path);
        assert!(has("other"));
        assert_eq!(after["data"].as_array().unwrap().iter().find(|n| n["path"] == "drawing").unwrap()["attributes"]["fake::drawing"]["objects"], 1);
        assert_eq!(picture(&path), json!("their picture"));
        _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn an_opened_image_is_named_after_its_file() {
        let mut host = headless();
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        let folder = folder("image");
        let path = folder.join("Gevel noord.png");
        std::fs::write(&path, [0x89, b'P', b'N', b'G', 0xff]).unwrap();
        host.execute("file.open", &json!({ "path": path })).unwrap();
        assert_eq!(inspect(&mut host)["name"], "Gevel noord");
        // Only that open: going back to the other drawing has no name.
        host.execute("document.select", &json!({ "index": 0 })).unwrap();
        assert_eq!(inspect(&mut host)["name"], "Untitled");
        _ = std::fs::remove_dir_all(&folder);
    }
}
