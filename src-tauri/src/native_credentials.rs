use keyring::{Entry, Error};

const FAILURE: &str = "Cannot access the system credential store.";
fn entry() -> Result<Entry, String> {
    Entry::new("com.pbjorklund.liner", "genius").map_err(|_| FAILURE.into())
}
fn read(entry: &Entry) -> Result<Option<String>, String> {
    match entry.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(Error::NoEntry) => Ok(None),
        Err(_) => Err(FAILURE.into()),
    }
}
#[tauri::command]
pub async fn has_token() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| Ok(read(&entry()?)?.is_some()))
        .await
        .map_err(|_| FAILURE)?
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
        let entry = entry()?;
        if value.is_empty() {
            if read(&entry)?.is_some() {
                entry.delete_credential().map_err(|_| FAILURE)?;
            }
        } else {
            entry.set_password(&value).map_err(|_| FAILURE)?;
        }
        let expected = (!value.is_empty()).then_some(value);
        if read(&entry)? != expected {
            return Err("Could not verify the saved Genius setting.".into());
        }
        Ok(())
    })
    .await
    .map_err(|_| FAILURE)?
}
pub async fn token() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        read(&entry()?)?.ok_or_else(|| "Connect Genius in Settings.".into())
    })
    .await
    .map_err(|_| FAILURE)?
}
