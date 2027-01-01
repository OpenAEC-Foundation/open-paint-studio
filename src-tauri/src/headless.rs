//! The session without a window of paint-cli (src/bin): the one of the Blueprint, with `file.new` as the app does it. Only
//! paint-cli has it, so the app itself does not carry the engine of the module (V8).
use openaec_command::{link::CONTINUE, Folders, Front, Host, Undone};
use openaec_paint_studio_lib::remote_paths;
use openaec_paint_studio_lib::tool::{commands, APP};
use openaec_session::{file, Module, Session, IFCX};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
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
    let roots = assistant_roots(&folders);
    let session = Session::new(APP, commands(), module, folders, file);
    asked.lock().map_err(|e| e.to_string())?.clear();
    let session = session?;
    let as_opened = session.front().path.into_iter().collect();
    Ok(Box::new(Headless { session, asked, as_opened, roots }))
}

/// The folders of an assistant, or None for the person's own command line, which may go everywhere (src/remote_paths.rs).
fn assistant_roots(folders: &Folders) -> Option<Vec<PathBuf>> {
    (*folders != Folders::everywhere()).then(|| folders.read.iter().chain(&folders.write).cloned().collect())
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
    /// The files whose drawing the session compares with what the module wrote when it read them, or saved them without a
    /// new picture: saving one of them unchanged writes that same text again, so not one byte of the file changes. After a
    /// save with a picture the session compares with that one, so the next save has the picture too. Only a `file.open`
    /// that read the file puts one here: one that only showed the tab of the file, with its changes, does not; a document
    /// of another session (`CONTINUE`) has what that session compares with, so it takes one out.
    as_opened: HashSet<PathBuf>,
    /// An assistant gives no path to another computer; None for the person (src/remote_paths.rs).
    roots: Option<Vec<PathBuf>>,
}

/// `file.open` with `kind: project` opens only an .ifcx or .ifcxb, as in the app (notOfKind in src/module/commands.ts).
fn of_kind(id: &str, params: &Value) -> Result<(), String> {
    let ("file.open", Some("project"), Some(path)) = (id, params["kind"].as_str(), params["path"].as_str()) else { return Ok(()) };
    let extension = Path::new(path).extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase);
    if matches!(extension.as_deref(), Some("ifcx" | "ifcxb")) { Ok(()) } else { Err("file.open: kind is project, so path has to end in .ifcx or .ifcxb.".into()) }
}

impl Headless {
    /// Before anything touches the disk. CONTINUE comes from the app, with the file the person had open.
    fn no_remote_paths(&self, id: &str, params: &Value) -> Result<(), String> {
        match &self.roots {
            Some(roots) if id != CONTINUE => remote_paths::check_params(params, roots),
            _ => Ok(()),
        }
    }

    fn tell(&self, change: impl FnOnce(&mut Told)) -> Result<(), String> {
        change(&mut *self.asked.lock().map_err(|e| e.to_string())?);
        Ok(())
    }
}

impl Host for Headless {
    fn execute(&mut self, id: &str, params: &Value) -> Result<Value, String> {
        self.no_remote_paths(id, params)?;
        of_kind(id, params)?;
        let canvas: Map<String, Value> = params.as_object().into_iter().flatten().filter(|(name, _)| *name != "discard").map(|(name, value)| (name.clone(), value.clone())).collect();
        let saving = matches!(id, "file.save" | "file.saveAs");
        // A file gets a new picture when something changed, or when it is another file. Saved unchanged, the drawing is
        // written as it was opened: with the picture of the file, or, when it had none, still without one.
        let front = self.session.front();
        let other = params["path"].as_str().is_some_and(|path| front.path.as_ref().is_none_or(|own| !file::same(Path::new(path), own)));
        let picture = if front.unsaved || other || !front.path.as_ref().is_some_and(|own| self.as_opened.contains(own)) { Picture::File } else { Picture::Step };
        self.tell(|told| {
            if id == "file.new" && !canvas.is_empty() {
                told.canvas = Some(Value::Object(canvas));
            }
            if id == "file.open" {
                told.name = params["path"].as_str().and_then(name);
            }
            if saving {
                told.picture = picture.clone();
            }
        })?;
        let mut done = self.session.execute(id, params);
        // Someone else drew in the file too: then only the picture of the whole is in the way (see Picture::AsIn).
        let path = self.session.front().path;
        if let (true, Err(why), Some(path)) = (saving, &done, path.clone()) {
            if why.ends_with(CLASH) {
                self.tell(|told| told.picture = Picture::AsIn(path))?;
                done = self.session.execute(id, params);
            }
        }
        if let (Ok(_), Some(path)) = (&done, path) {
            // Read, the document is as it is in the file: nothing unsaved. Only shown, it still has its changes.
            let read = id == "file.open" && !self.session.front().unsaved;
            if read || saving && picture == Picture::Step {
                self.as_opened.insert(path);
            } else if saving || id == CONTINUE {
                self.as_opened.remove(&path);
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
        // Which ones it saved, it does not say: from now on they all get the picture.
        self.as_opened.clear();
    }

    fn allow(&mut self, folders: Folders) {
        self.roots = assistant_roots(&folders);
        self.session.allow(folders)
    }

    fn run_all(&mut self, calls: &[(&str, &Value)]) -> Option<Result<Vec<Value>, Undone>> {
        for (at, (id, params)) in calls.iter().enumerate() {
            if let Err(error) = self.no_remote_paths(id, params) {
                return Some(Err(Undone { at: Some(at), error }));
            }
        }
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
    fn a_project_is_only_an_ifcx_or_ifcxb() {
        let mut host = headless();
        let error = host.execute("file.open", &json!({ "path": "photo.png", "kind": "project" })).unwrap_err();
        assert_eq!(error, "file.open: kind is project, so path has to end in .ifcx or .ifcxb.");
        assert!(of_kind("file.open", &json!({ "path": "C:/a/B.IFCXB", "kind": "project" })).is_ok());
        assert!(of_kind("file.export", &json!({ "path": "a.png", "kind": "project" })).is_ok());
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

    #[test]
    fn saved_unchanged_a_file_keeps_every_byte_also_one_without_a_picture() {
        let (mut host, renders) = counting();
        let folder = folder("unchanged");
        let path = folder.join("shared.ifcx");
        // As shared.ifcx of check_tool.py: a file without a picture of the whole, in a layout of someone else.
        let text = "{\n  \"header\": { \"id\": \"fake\", \"ifcxVersion\": \"ifcx_alpha\" },\n  \"imports\": [], \"schemas\": {},\n  \"data\": [{ \"path\": \"drawing\", \"attributes\": { \"fake::drawing\": { \"name\": \"Gedeeld\", \"objects\": 0 } } }]\n}\n";
        std::fs::write(&path, text).unwrap();
        let at = json!({ "path": path });
        host.execute("file.open", &at).unwrap();
        host.execute("file.save", &json!({})).unwrap();
        host.execute("file.save", &at).unwrap();
        assert_eq!((std::fs::read_to_string(&path).unwrap().as_str(), *renders.lock().unwrap()), (text, 0));
        // Changed and saved twice: the second save keeps the picture the first one made.
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        host.execute("file.save", &json!({})).unwrap();
        host.execute("file.save", &json!({})).unwrap();
        assert_eq!(picture(&path), json!("picture of 1 objects"));
        // Back to what was opened, and saved: the file is that drawing again, with the picture of it.
        host.execute("edit.undo", &json!({})).unwrap();
        host.execute("file.save", &json!({})).unwrap();
        let after: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(after["data"][0]["attributes"]["fake::drawing"]["objects"], 0);
        assert_eq!(picture(&path), json!("picture of 0 objects"));
        _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn opening_a_file_that_is_open_with_changes_only_shows_it_and_its_picture_stays() {
        let (mut host, _) = counting();
        let folder = folder("shown");
        let path = folder.join("plan.ifcx");
        let at = json!({ "path": path });
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        host.execute("file.saveAs", &at).unwrap();
        host.execute("file.open", &at).unwrap();
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        host.execute("file.save", &json!({})).unwrap();
        assert_eq!(picture(&path), json!("picture of 2 objects"));
        // With changes, file.open only shows the file: the session still compares with the save that had a picture.
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        host.execute("file.open", &at).unwrap();
        assert!(host.front().unsaved);
        host.execute("edit.undo", &json!({})).unwrap();
        assert!(!host.front().unsaved);
        host.execute("file.save", &json!({})).unwrap();
        assert_eq!(picture(&path), json!("picture of 2 objects"));
        _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn edited_saved_and_taken_back_to_the_opened_drawing_the_file_gets_its_own_picture_again() {
        let (mut host, _) = counting();
        let folder = folder("back");
        let path = folder.join("plan.ifcx");
        let at = json!({ "path": path });
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        host.execute("file.saveAs", &at).unwrap();
        host.execute("file.open", &at).unwrap();
        host.execute("draw.shapes", &json!({ "shapes": [] })).unwrap();
        host.execute("file.save", &json!({})).unwrap();
        assert_eq!(picture(&path), json!("picture of 2 objects"));
        host.execute("edit.undo", &json!({})).unwrap();
        host.execute("file.save", &json!({})).unwrap();
        assert_eq!(picture(&path), json!("picture of 1 objects"));
        _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn an_assistant_gives_no_path_to_another_computer() {
        let mine = folder("remote");
        let mut host = session(Box::new(Fake::default()), Folders::new(vec![mine.clone()], vec![mine.clone()]), None).unwrap();
        for (id, path) in [("file.open", r"\\server\share\x.ifcx"), ("file.saveAs", "//server/share/x.ifcx"), ("file.export", r"\\?\UNC\server\share\x.png"), ("app.screenshot", r"\\.\pipe\x")] {
            let refused = host.execute(id, &json!({ "path": path })).unwrap_err();
            assert!(refused.contains("another computer"), "{id}: {refused}");
        }
        // Up from C: into the device namespace, or up out of the folder: the text says enough.
        for path in ["//?/C:/../UNC/server/share/x.ifcx".to_string(), format!("{}/../x.ifcx", mine.display())] {
            assert!(host.execute("file.open", &json!({ "path": path })).unwrap_err().contains("folders the person allowed"), "{path}");
        }
        let calls = [("file.open", &json!({ "path": r"\\server\share\x.ifcx" }))];
        assert!(matches!(host.run_all(&calls), Some(Err(Undone { at: Some(0), .. }))));
        // The person's own command line goes everywhere; an assistant has the folders the person allowed, also a share.
        // (Not tried on the disk: a test does not connect to another computer.)
        assert_eq!(assistant_roots(&Folders::everywhere()), None);
        let share = PathBuf::from(r"\\server\share");
        assert_eq!(assistant_roots(&Folders::new(vec![share.clone()], vec![mine.clone()])), Some(vec![share, mine]));
    }
}
