use reqwest::{header, Client, StatusCode};
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

use crate::USER_AGENT;

fn text(track: &Value, key: &str) -> String {
    track[key].as_str().unwrap_or("").trim().to_owned()
}

fn seconds(track: &Value) -> Option<String> {
    let secs = track["duration"].as_f64()? / 1000.0;
    (1.0..=3600.0).contains(&secs).then(|| format!("{secs:.0}"))
}

fn transport(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "The lyrics service did not answer in time. Check your connection.".into()
    } else {
        "Cannot reach the lyrics service. Check your connection.".into()
    }
}

#[derive(Default)]
struct Schedule {
    available: Option<Instant>,
    cooldown: Option<Instant>,
}

impl Schedule {
    fn delay(&self, now: Instant) -> Result<Duration, String> {
        if let Some(until) = self.cooldown.filter(|until| *until > now) {
            return Err(format!(
                "LRCLIB asked Liner to wait. Try again in {} s.",
                (until - now).as_secs() + 1
            ));
        }
        Ok(self
            .available
            .map_or(Duration::ZERO, |t| t.saturating_duration_since(now)))
    }

    fn backoff(&mut self, now: Instant, value: Option<&str>) -> String {
        let seconds = value
            .and_then(crate::artwork::retry_after)
            .unwrap_or(2)
            .max(1);
        // No automatic retries. A new play or an explicit retry shares this limit.
        let jitter = Duration::from_millis(fastrand::u64(1..=300));
        let until = now
            .checked_add(Duration::from_secs(seconds))
            .and_then(|t| t.checked_add(jitter));
        self.cooldown = Some(until.unwrap_or_else(|| now + Duration::from_secs(u32::MAX.into())));
        self.delay(now).unwrap_err()
    }
}

static SCHEDULE: Mutex<Schedule> = Mutex::const_new(Schedule {
    available: None,
    cooldown: None,
});

/// Keep enough information to revalidate this recording without resending the search.
fn conditional(request: reqwest::RequestBuilder, revision: &Value) -> reqwest::RequestBuilder {
    let mut request = request;
    for (field, name) in [
        ("etag", header::IF_NONE_MATCH),
        ("modified", header::IF_MODIFIED_SINCE),
    ] {
        if let Some(value) = revision[field].as_str().filter(|v| v.len() <= 512) {
            if let Ok(value) = header::HeaderValue::from_str(value) {
                request = request.header(name, value);
            }
        }
    }
    request
}

fn validator(response: &reqwest::Response, name: header::HeaderName) -> Option<String> {
    response
        .headers()
        .get(name)?
        .to_str()
        .ok()
        .filter(|v| v.len() <= 512)
        .map(str::to_owned)
}

async fn get_json(request: reqwest::RequestBuilder) -> Result<Option<Value>, String> {
    let mut schedule = SCHEDULE.lock().await;
    tokio::time::sleep(schedule.delay(Instant::now())?).await;
    let result = fetch(request, &mut schedule).await;
    schedule.available = Some(Instant::now() + Duration::from_millis(250));
    result
}

async fn fetch(
    request: reqwest::RequestBuilder,
    schedule: &mut Schedule,
) -> Result<Option<Value>, String> {
    let mut response = request.send().await.map_err(transport)?;
    match response.status() {
        StatusCode::NOT_MODIFIED => return Ok(Some(json!({"unchanged":true}))),
        StatusCode::NOT_FOUND => return Ok(None),
        StatusCode::OK => {}
        StatusCode::TOO_MANY_REQUESTS | StatusCode::SERVICE_UNAVAILABLE => {
            return Err(schedule.backoff(
                Instant::now(),
                validator(&response, header::RETRY_AFTER).as_deref(),
            ));
        }
        code => return Err(format!("LRCLIB returned HTTP {}.", code.as_u16())),
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(transport)? {
        if bytes.len() + chunk.len() > 4_000_000 {
            return Err("Lyrics response too large.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let mut data: Value =
        serde_json::from_slice(&bytes).map_err(|_| "Unreadable lyrics response.")?;
    if data.is_object() {
        data["etag"] = json!(validator(&response, header::ETAG));
        data["modified"] = json!(validator(&response, header::LAST_MODIFIED));
    }
    Ok(Some(data))
}

fn details(row: &Value) -> Value {
    json!({"trackName":row["trackName"], "artistName":row["artistName"],
        "albumName":row["albumName"], "duration":row["duration"]})
}

fn candidates(rows: &Value) -> Value {
    let records = rows
        .as_array()
        .into_iter()
        .flatten()
        .take(20)
        .map(|row| {
            let mut item = details(row);
            for field in ["id", "instrumental", "hasSyncedLyrics", "hasPlainLyrics"] {
                item[field] = row[field].clone();
            }
            item
        })
        .collect::<Vec<_>>();
    json!({"candidates":records})
}

fn result(row: &Value) -> Option<Value> {
    let text = |key: &str| row[key].as_str().filter(|s| s.len() <= 500_000);
    let synced = text("syncedLyrics");
    let plain = text("plainLyrics");
    if row["instrumental"] == true || (synced.is_none() && plain.is_none()) {
        return None;
    }
    Some(
        json!({"syncedLyrics":synced, "id":row["id"].as_u64(), "recording":details(row),
        "lyricsfile":text("lyricsfile"), "hasWordSync":row["hasWordSync"].as_bool(),
        "plainLyrics":plain, "etag":row["etag"].as_str(),"modified":row["modified"].as_str()}),
    )
}

/// The shared reader selects editions. Never retry by dropping the duration
/// or replacing the artist with the last guest on the track.
#[tauri::command]
pub async fn lrclib(
    client: tauri::State<'_, Client>,
    track: Value,
    revision: Option<Value>,
    search: Option<bool>,
) -> Result<Value, String> {
    if let Some(saved) = revision.filter(|r| r["id"].as_u64().is_some_and(|id| id > 0)) {
        return refresh(&client, &saved).await;
    }
    if search == Some(true) {
        let rows = get_json(request(&client, &track, true)).await?;
        return Ok(candidates(&rows.unwrap_or(Value::Null)));
    }
    lookup(&client, track).await
}

async fn refresh(client: &Client, saved: &Value) -> Result<Value, String> {
    let id = saved["id"].as_u64().ok_or("Missing recording ID.")?;
    let request = client
        .get(format!("https://lrclib.net/api/get/{id}"))
        .header(header::USER_AGENT, USER_AGENT)
        .timeout(Duration::from_secs(10));
    match get_json(conditional(request, saved)).await? {
        Some(row) if row["unchanged"] == true => Ok(json!({"unchanged":true})),
        Some(row) if row["id"] == id => Ok(result(&row).unwrap_or(Value::Null)),
        _ => Ok(Value::Null),
    }
}

fn request(client: &Client, track: &Value, search: bool) -> reqwest::RequestBuilder {
    let path = if search { "v2/search" } else { "get" };
    let mut request = client
        .get(format!("https://lrclib.net/api/{path}"))
        .header(header::USER_AGENT, USER_AGENT)
        .timeout(Duration::from_secs(10))
        .query(&[
            ("track_name", text(track, "title")),
            ("artist_name", text(track, "artist")),
        ]);
    if !search {
        let album = text(track, "album");
        if !album.is_empty() {
            request = request.query(&[("album_name", album)]);
        }
        if let Some(duration) = seconds(track) {
            request = request.query(&[("duration", duration)]);
        }
    }
    request
}

pub async fn lookup(client: &Client, track: Value) -> Result<Value, String> {
    let row = get_json(request(client, &track, false)).await?;
    Ok(row.as_ref().and_then(result).unwrap_or(Value::Null))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_and_new_tracks_share_the_lyrics_cooldown() {
        let now = Instant::now();
        let mut schedule = Schedule {
            available: Some(now + Duration::from_millis(250)),
            cooldown: None,
        };
        assert_eq!(schedule.delay(now).unwrap(), Duration::from_millis(250));
        assert!(schedule.backoff(now, Some("12")).contains("13 s"));
        assert!(schedule.delay(now + Duration::from_secs(12)).is_err());
        assert_eq!(
            schedule.delay(now + Duration::from_secs(13)).unwrap(),
            Duration::ZERO
        );
        assert!(!schedule
            .backoff(now, Some("not public"))
            .contains("not public"));
    }
    #[test]
    fn include_the_same_recordings_text_but_not_unrelated_fields() {
        let row = json!({"id": 9, "syncedLyrics": "[00:02]Gate", "plainLyrics": "Gate\nPlatform", "artistName":"Fixture"});
        let item = result(&row).unwrap();
        assert_eq!(item["plainLyrics"], "Gate\nPlatform");
        assert!(item.get("artistName").is_none());
        assert!(result(&json!({"instrumental":true, "syncedLyrics":"[00:02]Gate"})).is_none());
    }
    #[test]
    fn metadata_search_and_plain_lyrics_are_separate() {
        let row = json!({"id":9, "trackName":"Gate", "artistName":"North Loop", "albumName":"Stations", "duration":421,
            "plainLyrics":"Gate", "hasSyncedLyrics":false, "hasPlainLyrics":true, "instrumental":false});
        let item = result(&row).unwrap();
        assert_eq!(item["plainLyrics"], "Gate");
        assert_eq!(item["recording"]["duration"], 421);
        let search = candidates(&json!([row]));
        assert_eq!(search["candidates"][0]["id"], 9);
        assert!(search["candidates"][0].get("plainLyrics").is_none());
        let track = json!({"title":"Gate", "artist":"North Loop", "album":"Stations", "duration":421100, "player":"private"});
        let client = Client::new();
        let url = |search| {
            request(&client, &track, search)
                .build()
                .unwrap()
                .url()
                .clone()
        };
        assert_eq!(
            url(true).as_str(),
            "https://lrclib.net/api/v2/search?track_name=Gate&artist_name=North+Loop"
        );
        assert_eq!(url(false).as_str(), "https://lrclib.net/api/get?track_name=Gate&artist_name=North+Loop&album_name=Stations&duration=421");
    }
    #[test]
    fn fine_timing_is_optional_and_bounded() {
        let mut row =
            json!({"syncedLyrics":"[00:00]Fog","hasWordSync":true,"lyricsfile":"version: '1.0'"});
        let reply = result(&row).unwrap();
        assert_eq!(reply["hasWordSync"], true);
        assert_eq!(reply["lyricsfile"], row["lyricsfile"]);
        row["lyricsfile"] = json!("X".repeat(500_001));
        assert!(result(&row).unwrap()["lyricsfile"].is_null());
    }

    #[test]
    fn revalidation_uses_only_the_provider_validators() {
        let saved = json!({"etag":"\"edition-2\"", "modified":"Wed, 21 Oct 2015 07:28:00 GMT", "source":"local-only"});
        let request = conditional(Client::new().get("https://lrclib.net/api/get/12"), &saved)
            .build()
            .unwrap();
        assert_eq!(request.headers()[header::IF_NONE_MATCH], "\"edition-2\"");
        assert_eq!(
            request.headers()[header::IF_MODIFIED_SINCE],
            "Wed, 21 Oct 2015 07:28:00 GMT"
        );
        assert_eq!(request.headers().len(), 2);
        assert!(request.url().query().is_none());
        assert!(request.body().is_none());
    }
}
