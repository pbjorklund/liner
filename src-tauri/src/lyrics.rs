use reqwest::{header, Client, StatusCode};
use serde_json::{json, Value};
use std::time::Duration;

pub const USER_AGENT: &str = "Liner v0.1.0 (personal desktop companion for SONE)";

fn text(track: &Value, key: &str) -> String {
    track[key].as_str().unwrap_or("").trim().to_owned()
}

fn first_artist(artists: &str) -> String {
    artists.split(',').next().unwrap_or("").trim().to_owned()
}

fn last_artist(artists: &str) -> String {
    artists
        .split(',')
        .next_back()
        .unwrap_or("")
        .trim()
        .to_owned()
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

fn status(code: u16, retry_after: Option<&str>) -> String {
    match code {
        429 | 503 => format!(
            "The lyrics service asked Liner to slow down.{}",
            retry_after
                .map(|s| format!(" Retry in {s} s."))
                .unwrap_or_default()
        ),
        code => format!("The lyrics service returned HTTP {code}."),
    }
}

/// JSON for 200, None for 404, otherwise a readable error.
async fn get_json(request: reqwest::RequestBuilder) -> Result<Option<Value>, String> {
    let response = request.send().await.map_err(transport)?;
    let retry = response
        .headers()
        .get(header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    match response.status() {
        StatusCode::OK => Ok(response.json().await.ok()),
        StatusCode::NOT_FOUND => Ok(None),
        code => Err(status(code.as_u16(), retry.as_deref())),
    }
}

fn synced(row: &Value) -> Option<&str> {
    if row["instrumental"] == true {
        return None;
    }
    row["syncedLyrics"].as_str()
}

fn distance(row: &Value, duration: f64) -> f64 {
    (row["duration"].as_f64().unwrap_or(0.0) * 1000.0 - duration).abs()
}

/// Best synced lyrics for a track: the exact-signature endpoint first, then a duration-ranked search.
#[tauri::command]
pub async fn lrclib(client: tauri::State<'_, Client>, track: Value) -> Result<Value, String> {
    lookup(&client, track).await
}

pub async fn lookup(client: &Client, track: Value) -> Result<Value, String> {
    let base = |path: &str| {
        client
            .get(format!("https://lrclib.net/api/{path}"))
            .header(header::USER_AGENT, USER_AGENT)
            .timeout(Duration::from_secs(10))
    };
    let title = text(&track, "title");
    let artists = text(&track, "artist");
    let album = text(&track, "album");
    // SONE joins multiple artists with ", "; services differ in which form they index.
    let forms: Vec<String> = [
        artists.clone(),
        first_artist(&artists),
        last_artist(&artists),
    ]
    .into_iter()
    .filter(|form| !form.is_empty())
    .collect();
    let mut query = vec![("album_name", album.clone())];
    if let Some(duration) = seconds(&track) {
        query.push(("duration", duration));
    }
    for artist in &forms {
        let mut signed = vec![
            ("track_name", title.clone()),
            ("artist_name", artist.clone()),
        ];
        signed.extend(query.iter().cloned());
        if let Ok(Some(row)) = get_json(base("get").query(&signed)).await {
            if let Some(lyrics) = synced(&row) {
                return Ok(json!({ "syncedLyrics": lyrics }));
            }
        }
    }
    for artist in &forms {
        if let Ok(Some(row)) = get_json(base("get").query(&[
            ("track_name", title.clone()),
            ("artist_name", artist.clone()),
        ]))
        .await
        {
            if let Some(lyrics) = synced(&row) {
                return Ok(json!({ "syncedLyrics": lyrics }));
            }
        }
    }
    let rows = get_json(base("search").query(&[
        ("q", format!("{title} {artists}")),
        ("artist_name", artists.clone()),
    ]))
    .await?
    .and_then(|rows| rows.as_array().cloned())
    .unwrap_or_default();
    let duration = track["duration"].as_f64().unwrap_or_default();
    rows.iter()
        .filter(|row| synced(row).is_some())
        .filter(|row| duration <= 0.0 || distance(row, duration) <= 3000.0)
        .min_by(|a, b| distance(a, duration).total_cmp(&distance(b, duration)))
        .map(|row| json!({ "syncedLyrics": synced(row) }))
        .ok_or_else(|| "No synced lyrics found for this track.".into())
}
