use std::{
    env, fs,
    io::{self, Write},
    path::PathBuf,
};

fn path() -> io::Result<PathBuf> {
    Ok(dirs::config_dir()
        .ok_or_else(|| io::Error::other("Missing config directory"))?
        .join("com.pbjorklund.liner/title-bar"))
}
fn decorated(mode: &str, desktop: &str, hyprland: bool) -> Result<bool, String> {
    match mode {
        "system" => Ok(true),
        "borderless" => Ok(false),
        "auto" => Ok(!hyprland
            && !desktop.split(':').any(|name| {
                name.eq_ignore_ascii_case("hyprland") || name.eq_ignore_ascii_case("omarchy")
            })),
        _ => Err("Unknown title bar style.".into()),
    }
}
fn decorations(mode: &str) -> Result<bool, String> {
    decorated(
        mode,
        &env::var("XDG_CURRENT_DESKTOP").unwrap_or_default(),
        env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some_and(|s| !s.is_empty()),
    )
}
fn load() -> Result<String, String> {
    let mode = match fs::read_to_string(path().map_err(|e| e.to_string())?) {
        Ok(s) => s.trim().to_owned(),
        Err(e) if e.kind() == io::ErrorKind::NotFound => "auto".to_owned(),
        Err(_) => return Err("Could not read the title bar setting.".into()),
    };
    decorations(&mode)?;
    Ok(mode)
}
pub fn startup() -> bool {
    decorations(&load().unwrap_or_else(|_| "auto".into())).unwrap_or(true)
}

#[tauri::command]
pub fn title_bar(window: tauri::WebviewWindow, mode: Option<String>) -> Result<String, String> {
    let Some(mode) = mode else { return load() };
    let enabled = decorations(&mode)?;
    let path = path().map_err(|e| e.to_string())?;
    let dir = path.parent().ok_or("Missing config directory")?;
    let fail = "Could not save the title bar preference.";
    fs::create_dir_all(dir).map_err(|_| fail)?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|_| fail)?;
    file.write_all(mode.as_bytes()).map_err(|_| fail)?;
    let original = window
        .is_decorated()
        .map_err(|_| "Cannot read window decorations.")?;
    window
        .set_decorations(enabled)
        .map_err(|_| "Cannot change window decorations.")?;
    if file.persist(path).is_err() {
        window
            .set_decorations(original)
            .map_err(|_| "Could not save or restore the title bar. Restart Liner.")?;
        return Err(fail.into());
    }
    Ok(mode)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn desktop_defaults_and_overrides() {
        for (desktop, hyprland, expected) in [
            ("Hyprland", false, false),
            ("Omarchy:hyprland", false, false),
            ("", true, false),
            ("GNOME", false, true),
            ("", false, true),
        ] {
            assert_eq!(decorated("auto", desktop, hyprland), Ok(expected));
            assert_eq!(decorated("system", desktop, hyprland), Ok(true));
            assert_eq!(decorated("borderless", desktop, hyprland), Ok(false));
        }
        assert!(decorated("bad", "", false).is_err());
    }
}
