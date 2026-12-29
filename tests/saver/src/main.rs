//! paint-saver <file with the request as JSON>: saves as the desktop app does, and prints the answer. Exit status 3: refused.
use std::path::PathBuf;
fn main() {
    let asked = std::fs::read_to_string(std::env::args().nth(1).expect("a request")).unwrap();
    let mut asked: serde_json::Value = serde_json::from_str(&asked).unwrap();
    let opened: Option<openaec_file::Opened> = serde_json::from_value(asked["opened"].take()).unwrap();
    let path = PathBuf::from(asked["path"].as_str().unwrap());
    let ours = asked["ours"].as_str().unwrap().to_string();
    let own = opened.as_ref().is_some_and(|o| openaec_file::same(&o.path, &path));
    match openaec_file::save(&path, opened.as_ref(), ours, &[], asked["overwrite"] == true && !own) {
        Ok(saved) => println!("{}", serde_json::to_string(&saved).unwrap()),
        Err(refused) => {
            println!("{}", serde_json::to_string(&refused).unwrap());
            std::process::exit(3)
        }
    }
}
