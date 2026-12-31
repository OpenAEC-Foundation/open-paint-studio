use std::{ffi::OsString, fs::File, io::Read, path::{Path, PathBuf}};

/// The files among the arguments. An absolute path stays as it is. A relative one is looked for in each of `folders`
/// (environment.rs), and without any in the current folder.
pub fn launch_paths(arguments: impl Iterator<Item = OsString>, folders: &[PathBuf]) -> Vec<PathBuf> {
    let here = [PathBuf::new()];
    let folders = if folders.is_empty() { &here } else { folders };
    arguments.filter(|value| !value.to_string_lossy().starts_with('-'))
        .filter_map(|value| folders.iter().map(|folder| folder.join(&value)).find(|path| path.is_file())).collect() // joining an absolute path gives that path
}

/// A photo is in a drawing twice (shared/ifcx.ts).
fn limit(path: &Path) -> u64 {
    let kind = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    if kind.starts_with("ifcx") { 128_000_000 } else { 64_000_000 }
}

pub fn read_launch_file(path: &Path) -> Result<Vec<u8>, String> {
    let limit = limit(path);
    let file = File::open(path).map_err(|error| error.to_string())?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > limit {
        return Err(format!("Only files up to {} MB can be opened", limit / 1_000_000));
    }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
    if bytes.len() as u64 > limit { return Err(format!("File exceeds {} MB", limit / 1_000_000)); }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn launch_accepts_real_paths_with_spaces_and_ignores_flags() {
        let path = std::env::temp_dir().join(format!("paint launch {}.png", std::process::id()));
        std::fs::write(&path, b"image bytes").unwrap();
        let paths = launch_paths(vec![OsString::from("--flag"), OsString::from("/nonexistent-paint-file"), path.clone().into_os_string()].into_iter(), &[PathBuf::new()]);
        assert_eq!(paths, vec![path.clone()]);
        assert_eq!(read_launch_file(&path).unwrap(), b"image bytes");
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn a_relative_path_is_looked_for_in_the_folders_in_turn() {
        let root = std::env::temp_dir().join(format!("paint folders {}", std::process::id()));
        let (first, second) = (root.join("first"), root.join("second"));
        for folder in [&first, &second] { std::fs::create_dir_all(folder).unwrap(); std::fs::write(folder.join("both.png"), b"image").unwrap(); }
        std::fs::write(second.join("plan.png"), b"image").unwrap();
        let find = |name: &str| launch_paths([OsString::from(name)].into_iter(), &[first.clone(), second.clone()]);
        assert_eq!(find("plan.png"), [second.join("plan.png")]);
        assert_eq!(find("both.png"), [first.join("both.png")]);
        assert!(find("nowhere.png").is_empty());
        assert_eq!(launch_paths([second.join("plan.png").into_os_string()].into_iter(), &[first.clone()]), [second.join("plan.png")]);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn without_any_folder_no_argument_is_lost() {
        let path = std::env::temp_dir().join(format!("paint nowhere {}.png", std::process::id()));
        std::fs::write(&path, b"image").unwrap();
        // Cargo runs the tests in the folder of the crate.
        let paths = launch_paths([path.clone().into_os_string(), "Cargo.toml".into(), "no such file.png".into()].into_iter(), &[]);
        assert_eq!(paths, [path.clone(), PathBuf::from("Cargo.toml")]);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn oversized_launch_file_is_rejected_before_reading() {
        let path = std::env::temp_dir().join(format!("paint oversized {}.png", std::process::id()));
        File::create(&path).unwrap().set_len(64_000_001).unwrap();
        assert!(read_launch_file(&path).unwrap_err().contains("64 MB"));
        std::fs::remove_file(path).unwrap();
    }
}
