use std::{
    fs,
    io::{self, Write},
    path::Path,
    process::{Command, Stdio},
    sync::Mutex,
};

const APP: &str = "com.pbjorklund.liner";
const ERROR: &str =
    "Could not access the login keyring. Unlock it and check that secret-tool is installed.";
const MIGRATION:&str="Could not migrate the old Genius setting. Check the permissions on Liner’s user configuration.";
static LOCK: Mutex<()> = Mutex::new(());

fn tool(action: &str) -> Command {
    let mut command = Command::new("/usr/bin/secret-tool");
    command.env_remove("GENIUS_CLIENT_TOKEN").arg(action);
    if action == "store" {
        command.arg("--label=Liner · Genius access token");
    }
    command.args(["application", APP, "provider", "genius"]);
    #[cfg(test)]
    command.args(["test-instance", &std::process::id().to_string()]);
    command
}
fn lookup() -> Result<Option<String>, String> {
    let out = tool("lookup").output().map_err(|_| ERROR)?;
    if out.status.success() {
        let value = String::from_utf8(out.stdout).map_err(|_| ERROR)?;
        return Ok(Some(value.trim_end().to_owned()));
    }
    if out.status.code() == Some(1) && out.stderr.is_empty() {
        return Ok(None);
    }
    Err(ERROR.into())
}
fn save(value: &str) -> Result<(), String> {
    if value.chars().any(|c| c.is_control() || c.is_whitespace()) || value.is_empty() {
        return Err("Enter a token without spaces or line breaks.".into());
    }
    let mut child = tool("store")
        .stdin(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| ERROR)?;
    let written = child.stdin.take().ok_or(ERROR)?.write_all(value.as_bytes());
    let status = child.wait().map_err(|_| ERROR)?;
    if written.is_err() || !status.success() || lookup()?.as_deref() != Some(value) {
        return Err("Could not verify the saved Genius token. Check your login keyring.".into());
    }
    Ok(())
}
fn clear() -> Result<(), String> {
    if lookup()?.is_some()
        && (!tool("clear").output().map_err(|_| ERROR)?.status.success() || lookup()?.is_some())
    {
        return Err("Could not remove the Genius token from the login keyring.".into());
    }
    Ok(())
}
fn migrate(path: &Path) -> Result<(), String> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(MIGRATION.into()),
    };
    let mut rest = String::new();
    let mut token = None;
    for line in text.split_inclusive('\n') {
        if let Some(value) = line.trim().strip_prefix("GENIUS_CLIENT_TOKEN=") {
            token = Some(value.trim().trim_matches(['\'', '"']));
        } else {
            rest.push_str(line)
        }
    }
    let Some(value) = token.filter(|v| !v.is_empty()) else {
        return Ok(());
    };
    match lookup()?{
 None=>save(value)?,Some(existing) if existing!=value=>return Err("The keyring and old Liner config contain different Genius tokens. Resolve the old config before migrating.".into()),_=>{}
 }
    // Replace only after a verified readback, retaining other settings and comments.
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(MIGRATION)?).map_err(|_| MIGRATION)?;
    file.write_all(rest.as_bytes()).map_err(|_| MIGRATION)?;
    if fs::read_to_string(path).map_err(|_| MIGRATION)? != text {
        return Err(MIGRATION.into());
    }
    file.persist(path).map_err(|_| MIGRATION)?;
    Ok(())
}
fn access<T>(operation: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let _guard = LOCK.lock().map_err(|_| ERROR)?;
    let config = dirs::config_dir().ok_or(MIGRATION)?.join(APP).join(".env");
    migrate(&config)?;
    operation()
}
pub fn status() -> Result<bool, String> {
    access(|| Ok(lookup()?.is_some()))
}
#[tauri::command]
pub async fn has_token() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(status)
        .await
        .map_err(|_| ERROR)?
}
#[tauri::command]
pub async fn set_secret(
    value: String,
    client: tauri::State<'_, reqwest::Client>,
) -> Result<(), String> {
    super::validate_token(&client, &value).await?;
    store(value).await
}
pub async fn store(value: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        access(|| {
            if value.is_empty() {
                clear()
            } else {
                save(&value)
            }
        })
    })
    .await
    .map_err(|_| ERROR)?
}
pub async fn token() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| access(lookup))
        .await
        .map_err(|_| ERROR)??
        .ok_or_else(|| "Connect Genius in Settings.".into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_secret_leaves_other_settings_intact() {
        let file = tempfile::NamedTempFile::new().unwrap();
        fs::write(file.path(), "OTHER=value\n").unwrap();
        migrate(file.path()).unwrap();
        assert_eq!(fs::read_to_string(file.path()).unwrap(), "OTHER=value\n");
    }
    #[test]
    #[ignore = "requires an unlocked Linux Secret Service"]
    fn keyring_roundtrip() {
        assert!(lookup().unwrap().is_none());
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(".env");
        fs::write(&path, "# keep this\nGENIUS_CLIENT_TOKEN=fixture\nOTHER=1\n").unwrap();
        migrate(&path).unwrap();
        assert_eq!(fs::read_to_string(path).unwrap(), "# keep this\nOTHER=1\n");
        assert!(lookup().unwrap().as_deref() == Some("fixture"));
        save("replacement").unwrap();
        assert!(lookup().unwrap().as_deref() == Some("replacement"));
        clear().unwrap();
        assert!(lookup().unwrap().is_none());
    }
    #[test]
    fn rejects_invalid_input() {
        assert!(save("invalid\nvalue").is_err())
    }
}
