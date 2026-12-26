//! Windows Global System Media Transport Controls. Only read the selected
//! session's metadata. A missing or denied manager must not block local reading.
use crate::session_policy::{Session, Sessions, Source, Timeline, CHANGED};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::async_runtime::Mutex;
use tokio::time::timeout;
use windows::{
    core::{Error, HSTRING},
    Media::Control::{
        GlobalSystemMediaTransportControlsSession as Handle,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionMediaProperties as Properties,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    },
    Storage::Streams::DataReader,
};

const UNAVAILABLE: &str =
    "Windows media sessions are unavailable. Open the reader to use local files or search by hand.";
const DISCONNECTED: &str = "Cannot reach the player. Check that it is still running.";
const LIMIT: Duration = Duration::from_secs(2);

#[cfg(test)]
mod tests;

type Reply<T> = Result<T, &'static str>;

fn manager_error(e: Error) -> &'static str {
    if e.code() == windows::Win32::Foundation::E_ACCESSDENIED {
        "Windows denied access to media sessions. You can still open the reader."
    } else {
        UNAVAILABLE
    }
}

fn text(value: windows::core::Result<HSTRING>) -> String {
    value
        .unwrap_or_default()
        .to_string_lossy()
        .trim()
        .chars()
        .take(512)
        .collect()
}

fn source(handle: Handle, current: Option<&Handle>) -> Option<Source<Handle>> {
    let status = handle.GetPlaybackInfo().ok()?.PlaybackStatus().ok()?;
    if !matches!(status, Status::Playing | Status::Paused) {
        return None;
    }
    let id = text(handle.SourceAppUserModelId());
    if id.is_empty() || id.chars().any(char::is_control) {
        return None;
    }
    // Unpackaged players can use an executable path as their app ID. Keep
    // only a stable selector and a short display name outside the adapter.
    let name = id.rsplit(['/', '\\']).next()?.split(['!', '_']).next()?;
    let label = name
        .strip_suffix(".exe")
        .unwrap_or(name)
        .chars()
        .take(64)
        .collect();
    Some(Source {
        app: format!("windows:{:x}", Sha256::digest(id.as_bytes())),
        label,
        playing: status == Status::Playing,
        current: Some(&handle) == current,
        handle,
    })
}

fn scan(manager: &Manager) -> windows::core::Result<Vec<Source<Handle>>> {
    let list = manager.GetSessions()?;
    let current = manager.GetCurrentSession().ok();
    Ok((0..list.Size()?)
        .filter_map(|i| source(list.GetAt(i).ok()?, current.as_ref()))
        .collect())
}

#[derive(Default)]
struct Desktop {
    manager: Option<Manager>,
    sessions: Sessions<Handle>,
}

impl Desktop {
    async fn refresh(&mut self) -> Reply<()> {
        if self.manager.is_none() {
            let request = Manager::RequestAsync().map_err(manager_error)?;
            self.manager = Some(
                timeout(LIMIT, request)
                    .await
                    .map_err(|_| UNAVAILABLE)?
                    .map_err(manager_error)?,
            );
        }
        let manager = self.manager.as_ref().ok_or(UNAVAILABLE)?;
        match scan(manager) {
            Ok(sources) => {
                self.sessions.observe(sources);
                Ok(())
            }
            Err(e) => {
                self.manager = None;
                self.sessions.observe(Vec::new());
                Err(manager_error(e))
            }
        }
    }
}

#[derive(Default)]
pub struct Media(Mutex<Desktop>);

#[tauri::command]
pub async fn players(media: tauri::State<'_, Media>) -> Reply<Vec<Value>> {
    let mut desktop = media.0.lock().await;
    desktop.refresh().await?;
    let mut apps = std::collections::BTreeMap::new();
    for session in &desktop.sessions.all {
        apps.insert(&session.source.app, &session.source.label);
    }
    Ok(apps
        .into_iter()
        .map(|(name, label)| json!({"name":name,"label":label}))
        .collect())
}

fn timeline(handle: &Handle) -> Option<Timeline> {
    let t = handle.GetTimelineProperties().ok()?;
    Some(Timeline {
        start: t.StartTime().ok()?.Duration,
        end: t.EndTime().ok()?.Duration,
        position: t.Position().ok()?.Duration,
        updated: t.LastUpdatedTime().ok()?.UniversalTime,
        min_seek: t.MinSeekTime().unwrap_or_default().Duration,
        max_seek: t.MaxSeekTime().unwrap_or_default().Duration,
    })
}

fn windows_time() -> i64 {
    // FILETIME counts 100 ns units since 1601, Unix time starts in 1970.
    let unix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    116_444_736_000_000_000 + (unix.as_nanos() / 100) as i64
}

struct Recording {
    title: String,
    artist: String,
    album: String,
    props: Properties,
    timeline: Timeline,
    key: String,
}

impl Recording {
    async fn read(session: &Session<Handle>) -> Reply<Self> {
        let handle = &session.source.handle;
        let request = handle
            .TryGetMediaPropertiesAsync()
            .map_err(|_| DISCONNECTED)?;
        let props = timeout(LIMIT, request)
            .await
            .map_err(|_| DISCONNECTED)?
            .map_err(|_| DISCONNECTED)?;
        let title = text(props.Title());
        let artist = text(props.Artist());
        let album = text(props.AlbumTitle());
        let timeline = timeline(handle).unwrap_or_default();
        let key = session.key(&title, &artist, &album, timeline.duration());
        Ok(Self {
            title,
            artist,
            album,
            props,
            timeline,
            key,
        })
    }

    fn snapshot(self, session: &Session<Handle>) -> Value {
        if self.title.is_empty() {
            return Value::Null;
        }
        let source = &session.source;
        let rate = source
            .handle
            .GetPlaybackInfo()
            .and_then(|i| i.PlaybackRate())
            .and_then(|r| r.Value())
            .ok()
            .filter(|value| value.is_finite() && *value >= 0.0)
            .unwrap_or(1.0);
        let position = self.timeline.position(windows_time(), source.playing, rate);
        json!({
            "id":"", "title":self.title, "artist":self.artist, "album":self.album,
            "albumArtist":text(self.props.AlbumArtist()), "duration":self.timeline.duration(),
            "player":source.app,"source":source.label,"playing":source.playing,
            "speed":rate, "positionKnown":position.is_some(), "position":position.unwrap_or_default(),
            "seekKey":self.key, "session":null,
        })
    }
}

#[tauri::command]
pub async fn playback(media: tauri::State<'_, Media>, player: Option<String>) -> Reply<Value> {
    let mut desktop = media.0.lock().await;
    desktop.refresh().await?;
    let Some(session) = desktop.sessions.select(player.as_deref()) else {
        return Ok(Value::Null);
    };
    Ok(Recording::read(session).await?.snapshot(session))
}

async fn validated(desktop: &mut Desktop, player: &str, key: &str) -> Reply<(Handle, Recording)> {
    desktop.refresh().await?;
    let session = desktop.sessions.target(player)?;
    let recording = Recording::read(session).await?;
    if recording.key != key || recording.title.is_empty() {
        return Err(CHANGED);
    }
    Ok((session.source.handle.clone(), recording))
}

#[tauri::command]
pub async fn seek(
    media: tauri::State<'_, Media>,
    player: String,
    seek_key: String,
    position_ms: i64,
) -> Reply<()> {
    let mut desktop = media.0.lock().await;
    set_position(&mut desktop, &player, &seek_key, position_ms).await
}

async fn set_position(
    desktop: &mut Desktop,
    player: &str,
    seek_key: &str,
    position_ms: i64,
) -> Reply<()> {
    let (handle, recording) = validated(desktop, player, seek_key).await?;
    let supported = handle
        .GetPlaybackInfo()
        .and_then(|info| info.Controls())
        .and_then(|controls| controls.IsPlaybackPositionEnabled())
        .unwrap_or(false);
    let ticks = recording.timeline.seek(position_ms, supported)?;
    let failed = "The player could not seek to this line.";
    let request = handle
        .TryChangePlaybackPositionAsync(ticks)
        .map_err(|_| failed)?;
    match timeout(LIMIT, request).await {
        Ok(Ok(true)) => Ok(()),
        _ => Err(failed),
    }
}

// Read artwork once per recording, not on every position poll. Never open a
// URL from the player or pass an unbounded stream to the WebView.
async fn thumbnail(props: Properties) -> Option<String> {
    let open = props.Thumbnail().ok()?.OpenReadAsync().ok()?;
    let (reader, size) = {
        let stream = open.await.ok()?;
        let size = stream.Size().ok()?;
        if !(1..=1_000_000).contains(&size) {
            return None;
        }
        let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0).ok()?).ok()?;
        (reader, size)
    };
    if reader.LoadAsync(size as u32).ok()?.await.ok()? != size as u32 {
        return None;
    }
    let mut bytes = vec![0; size as usize];
    reader.ReadBytes(&mut bytes).ok()?;
    let mime = if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "jpeg"
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else {
        return None;
    };
    Some(format!(
        "data:image/{mime};base64,{}",
        STANDARD.encode(bytes)
    ))
}

#[tauri::command]
pub async fn session_art(
    media: tauri::State<'_, Media>,
    player: String,
    seek_key: String,
) -> Reply<Option<String>> {
    let mut desktop = media.0.lock().await;
    let (_, recording) = validated(&mut desktop, &player, &seek_key).await?;
    drop(desktop);
    Ok(timeout(LIMIT, thumbnail(recording.props))
        .await
        .ok()
        .flatten())
}
