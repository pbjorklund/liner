//! Translate the desktop media session into the reader's track and seek target.
use crate::players::{self, Selector, Source};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    hash::{BuildHasher, Hash, RandomState},
    sync::LazyLock,
    time::Duration,
};
use zbus::{
    zvariant::{OwnedObjectPath, OwnedValue},
    Connection, Proxy,
};

const NO_TRACK: &str = "/org/mpris/MediaPlayer2/TrackList/NoTrack";
const CHROMIUM: &str = "/org/chromium/MediaPlayer2/TrackList/Track";
const FIREFOX: &str = "/org/mpris/MediaPlayer2/firefox";

pub async fn connect() -> zbus::Result<Connection> {
    zbus::connection::Builder::session()?
        .method_timeout(Duration::from_secs(2))
        .build()
        .await
}

type Fields = HashMap<String, OwnedValue>;

fn text(fields: &Fields, key: &str) -> String {
    fields
        .get(key)
        .and_then(|v| <&str>::try_from(v).ok())
        .unwrap_or_default()
        .trim()
        .to_owned()
}

fn artists(fields: &mut Fields, key: &str) -> String {
    fields
        .remove(key)
        .and_then(|v| Vec::<String>::try_from(v).ok())
        .unwrap_or_default()
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(", ")
}

// Compare origins, paths and player URLs without exposing them to the WebView.
// IDs only need to agree within this process, never after restarting Liner.
fn transient(value: impl Hash) -> String {
    static STATE: LazyLock<RandomState> = LazyLock::new(RandomState::new);
    format!("{:016x}", STATE.hash_one(value))
}

// Chromium publishes a media session path, not a song ID. Firefox uses one
// constant path, but can publish the page URL. Only compare its web origin.
fn browser_session(path: &str, url: &str) -> Option<String> {
    if path.starts_with(CHROMIUM) {
        return Some(path.into());
    }
    if path != FIREFOX {
        return None;
    }
    let page = reqwest::Url::parse(url).ok()?;
    matches!(page.scheme(), "https" | "http").then(|| page.origin().ascii_serialization())
}

// A web page can play many songs, and its URL can contain private parameters.
// Keep stable provider IDs for local files and offsets; otherwise the reader
// keys them by artist and title. Never use a tab ID as a recording ID.
fn recording_id(url: &str) -> &str {
    if url
        .strip_prefix("tidal://track/")
        .is_some_and(|id| !id.is_empty() && id.bytes().all(|c| c.is_ascii_digit()))
        || url
            .strip_prefix("spotify:track:")
            .is_some_and(|id| !id.is_empty() && id.bytes().all(|c| c.is_ascii_alphanumeric()))
    {
        url
    } else {
        ""
    }
}

pub struct Recording {
    pub path: Option<OwnedObjectPath>,
    pub length: i64,
    pub seek_key: String,
    track: Value,
}

impl Recording {
    fn parse(mut fields: Fields, owner: &str) -> Option<Self> {
        let title = text(&fields, "xesam:title");
        let path = fields
            .remove("mpris:trackid")
            .and_then(|v| OwnedObjectPath::try_from(v).ok());
        let path_str = path.as_ref().map(|p| p.as_str()).unwrap_or_default();
        if title.is_empty() || path_str == NO_TRACK {
            return None;
        }
        let url = text(&fields, "xesam:url");
        let session = browser_session(path_str, &url).map(|s| transient((owner, s)));
        let id = recording_id(&url);
        let artist = artists(&mut fields, "xesam:artist");
        let album = text(&fields, "xesam:album");
        let length = fields
            .remove("mpris:length")
            .and_then(|v| i64::try_from(v).ok())
            .unwrap_or_default()
            .max(0);
        let bpm = fields
            .remove("xesam:audioBPM")
            .and_then(|v| i32::try_from(v).ok())
            .filter(|n| (30..=300).contains(n));
        let art = text(&fields, "mpris:artUrl");
        // Both Chromium and Firefox accept SetPosition without checking that
        // the supplied path still denotes the recording the listener clicked.
        let seek_key = transient((owner, path_str, &url, &artist, &title, &album, length));
        let track = json!({
            "title": title, "artist": artist, "album": album, "id": id,
            "albumArtist": artists(&mut fields, "xesam:albumArtist"),
            "date": text(&fields, "xesam:contentCreated"), "bpm": bpm,
            "art": if art.starts_with("https://") { &art } else { "" },
            "duration": length / 1000, "session": session, "seekKey": seek_key,
        });
        Some(Self {
            path,
            length,
            seek_key,
            track,
        })
    }

    pub async fn read(player: &Proxy<'_>) -> zbus::Result<Option<Self>> {
        let status: String = player.get_property("PlaybackStatus").await?;
        if !matches!(status.as_str(), "Paused" | "Playing") {
            return Ok(None);
        }
        let fields = player.get_property("Metadata").await?;
        let mut recording = Self::parse(fields, player.destination().as_str());
        if let Some(current) = &mut recording {
            current.track["playing"] = json!(status == "Playing");
        }
        Ok(recording)
    }
}

async fn snapshot(bus: &Connection, source: &Source) -> zbus::Result<Value> {
    let player = players::player_proxy(bus, &source.owner).await?;
    let Some(mut recording) = Recording::read(&player).await? else {
        return Ok(Value::Null);
    };
    let position = player
        .get_property::<i64>("Position")
        .await
        .ok()
        .filter(|p| *p >= 0);
    let track = &mut recording.track;
    track["positionKnown"] = json!(position.is_some());
    track["position"] = json!(position.unwrap_or_default() / 1000);
    track["player"] = json!(source.name);
    track["source"] = json!(source.label);
    Ok(recording.track)
}

pub async fn playback(
    bus: &Connection,
    selector: &Selector,
    chosen: Option<&str>,
) -> Result<Value, String> {
    let Some(source) = selector.select(bus, chosen).await? else {
        return Ok(Value::Null);
    };
    snapshot(bus, &source)
        .await
        .map_err(|_| format!("Waiting for {}. Start a track to connect.", source.label))
}

#[cfg(test)]
mod tests;
