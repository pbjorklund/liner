use std::{
    collections::HashMap,
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    process::Command,
};
use tauri::Manager;

fn config(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("lyrics-folder"))
}
fn selected(file: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(file) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}
#[tauri::command]
pub async fn library_folder(
    app: tauri::AppHandle,
    action: String,
) -> Result<Option<String>, String> {
    let file = config(&app)?;
    tauri::async_runtime::spawn_blocking(move || match action.as_str() {
        "get" => selected(&file),
        "disconnect" => {
            if selected(&file)?.is_some() {
                fs::remove_file(file).map_err(|e| e.to_string())?;
            }
            Ok(None)
        }
        "choose" => {
            let out = Command::new("/usr/bin/zenity")
                .env_remove("GENIUS_CLIENT_TOKEN")
                .args([
                    "--file-selection",
                    "--directory",
                    "--title=Connect a synced lyrics folder",
                ])
                .output()
                .map_err(|_| "Cannot start Zenity. Use Import folder instead.")?;
            if out.status.code() == Some(1) {
                return selected(&file);
            }
            if !out.status.success() {
                return Err("Could not open folder picker".into());
            }
            let raw = String::from_utf8(out.stdout).map_err(|_| "Choose a UTF-8 path")?;
            let path = raw.strip_suffix('\n').unwrap_or(&raw);
            if !Path::new(path).is_absolute() || !Path::new(path).is_dir() {
                return Err("Choose an accessible local or mounted folder".into());
            }
            fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
            fs::write(file, path).map_err(|e| e.to_string())?;
            Ok(Some(path.into()))
        }
        _ => Err("Unknown folder action".into()),
    })
    .await
    .map_err(|e| e.to_string())?
}

type Index = HashMap<String, (String, Option<String>)>;
fn scan(root: &Path, known: &HashMap<String, String>) -> io::Result<Index> {
    let mut dirs = vec![root.to_owned()];
    let mut result = Index::new();
    let mut total = 0;
    while let Some(dir) = dirs.pop() {
        for child in fs::read_dir(dir)? {
            let child = child?;
            let path = child.path();
            let kind = child.file_type()?;
            if child.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            if kind.is_dir() {
                dirs.push(path);
                continue;
            }
            if !kind.is_file()
                || !path
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("lrc"))
            {
                continue;
            }
            let info = child.metadata()?;
            if info.len() > 500_000 {
                continue;
            }
            total += info.len();
            if total > 50_000_000 || result.len() >= 20000 {
                return Err(io::Error::other(
                    "Choose a smaller folder (50 MB or 20,000 LRC files maximum)",
                ));
            }
            let name = path
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .into_owned();
            let version = format!("{:?}:{}", info.modified()?, info.len());
            let data = if known.get(&name) == Some(&version) {
                None
            } else {
                let mut text = String::new();
                match fs::File::open(&path)?
                    .take(500_001)
                    .read_to_string(&mut text)
                {
                    Ok(n) if n <= 500_000 => Some(text),
                    Ok(_) => continue,
                    Err(e) if e.kind() == io::ErrorKind::InvalidData => continue,
                    Err(e) => return Err(e),
                }
            };
            result.insert(name, (version, data));
        }
    }
    Ok(result)
}
#[tauri::command]
pub async fn scan_folder(
    app: tauri::AppHandle,
    known: HashMap<String, String>,
) -> Result<Index, String> {
    let file = config(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = selected(&file)?.ok_or("No connected folder")?;
        scan(Path::new(&path), &known).map_err(|e| format!("Cannot scan lyrics folder: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changes_and_deletions() {
        let root = std::env::temp_dir().join(format!("liner-test-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let path = root.join("1.LRC");
        fs::write(&path, "[00:01]a").unwrap();
        std::os::unix::fs::symlink(&path, root.join("link.lrc")).unwrap();
        let first = scan(&root, &HashMap::new()).unwrap();
        assert_eq!(first.len(), 1);
        let known = HashMap::from([("1.LRC".into(), first["1.LRC"].0.clone())]);
        assert!(scan(&root, &known).unwrap()["1.LRC"].1.is_none());
        fs::write(&path, "[00:02]bb").unwrap();
        assert_eq!(
            scan(&root, &known).unwrap()["1.LRC"].1.as_deref(),
            Some("[00:02]bb")
        );
        fs::remove_file(path).unwrap();
        assert!(scan(&root, &known).unwrap().is_empty());
        fs::remove_dir_all(root).unwrap();
    }
}
