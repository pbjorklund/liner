use reqwest::{redirect, Client, Url};
use serde_json::Value;
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

static LAST: Mutex<Option<Instant>> = Mutex::new(None);
const MB: &str = "https://musicbrainz.org/ws/2/";
fn endpoint(action: &str, value: &str) -> Result<Url, String> {
    let id = value.len() == 36 && value.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-');
    let mut url = match action {
        "groups" if value.len() <= 1024 => Url::parse(&format!("{MB}release-group/")),
        "editions" if id => Url::parse(&format!(
            "{MB}release/?fmt=json&limit=100&inc=media&release-group={value}"
        )),
        "images" if id => Url::parse(&format!("https://coverartarchive.org/release/{value}/")),
        _ => return Err("Invalid artwork request".into()),
    }
    .map_err(|_| "Invalid artwork address")?;
    if action == "groups" {
        url.query_pairs_mut()
            .append_pair("query", value)
            .append_pair("fmt", "json")
            .append_pair("limit", "10");
        // Match Android's URI encoding for spaces in Lucene queries.
        let encoded = url.query().unwrap_or_default().replace('+', "%20");
        url.set_query(Some(&encoded));
    }
    Ok(url)
}
fn permitted(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.host_str().is_some_and(|host| {
            matches!(
                host,
                "musicbrainz.org" | "coverartarchive.org" | "archive.org"
            ) || host.ends_with(".archive.org")
        })
}
fn throttle() {
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(at) = *last {
        std::thread::sleep(Duration::from_millis(1100).saturating_sub(at.elapsed()))
    }
    *last = Some(Instant::now());
}
async fn fetch(client: &Client, url: &Url) -> Result<reqwest::Response, String> {
    let mut delay = 2;
    loop {
        let response = client
            .get(url.clone())
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|_| "Cannot reach artwork service")?;
        if response.status().as_u16() != 503 || delay > 4 {
            return Ok(response);
        }
        let wait = match response.headers().get("retry-after") {
            Some(value) => match value.to_str().ok().and_then(|v| v.parse::<u64>().ok()) {
                Some(seconds) if seconds <= 10 => seconds.max(delay),
                _ => return Ok(response),
            },
            None => delay,
        };
        tauri::async_runtime::spawn_blocking(move || std::thread::sleep(Duration::from_secs(wait)))
            .await
            .map_err(|_| "Artwork lookup interrupted")?;
        if url.host_str() == Some("musicbrainz.org") {
            tauri::async_runtime::spawn_blocking(throttle)
                .await
                .map_err(|_| "Search unavailable")?;
        }
        delay *= 2;
    }
}
#[tauri::command]
pub async fn artwork(action: String, value: String) -> Result<Value, String> {
    let url = endpoint(&action, &value)?;
    if action != "images" {
        tauri::async_runtime::spawn_blocking(throttle)
            .await
            .map_err(|_| "Search unavailable")?;
    }
    let client = Client::builder()
        .user_agent("Liner/0.1.0 (https://github.com/pbjorklund/liner)")
        .timeout(Duration::from_secs(12))
        .redirect(redirect::Policy::custom(|attempt| {
            if attempt.previous().len() < 5 && permitted(attempt.url()) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|_| "Cannot start artwork lookup")?;
    let mut response = fetch(&client, &url).await?;
    if response.status().as_u16() == 404 {
        return Ok(Value::Null);
    }
    if !response.status().is_success() {
        return Err(format!(
            "Artwork lookup returned HTTP {}. Retry after: {}",
            response.status().as_u16(),
            response
                .headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("unknown")
        ));
    }
    let mut data = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Incomplete artwork listing")?
    {
        if data.len() + chunk.len() > 4_000_000 {
            return Err("Artwork listing too large".into());
        }
        data.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&data).map_err(|_| "Unexpected artwork listing".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires MusicBrainz and Cover Art Archive connectivity"]
    fn album_catalog() {
        tauri::async_runtime::block_on(async {
            let groups = artwork(
                "groups".into(),
                r#"releasegroup:"madvillainy" AND artist:"madvillain""#.into(),
            )
            .await
            .unwrap();
            let group = &groups["release-groups"][0];
            assert_eq!(group["title"], "Madvillainy");
            let releases = artwork("editions".into(), group["id"].as_str().unwrap().into())
                .await
                .unwrap();
            let release = releases["releases"]
                .as_array()
                .unwrap()
                .iter()
                .max_by_key(|r| r["cover-art-archive"]["count"].as_u64())
                .unwrap();
            let list = artwork("images".into(), release["id"].as_str().unwrap().into())
                .await
                .unwrap();
            let scans = list["images"].as_array().unwrap();
            assert!(!scans.is_empty());
            println!(
                "{} scans; example image URL: {}",
                scans.len(),
                scans[0]["image"]
            );
        })
    }
    #[test]
    #[ignore = "requires Cover Art Archive connectivity"]
    fn direct_edition() {
        tauri::async_runtime::block_on(async {
            let listing = artwork(
                "images".into(),
                "b88edf3d-7a88-4d1e-b51b-50022fde5708".into(),
            )
            .await
            .unwrap();
            assert_eq!(listing["images"][0]["front"], true);
        })
    }
    #[test]
    fn limits_metadata_requests() {
        assert!(endpoint("images", "../invalid").is_err());
        assert!(permitted(
            &Url::parse("https://ia8001.us.archive.org/example").unwrap()
        ));
        assert!(!permitted(
            &Url::parse("https://notarchive.org/example").unwrap()
        ));
        assert!(!permitted(
            &Url::parse("http://archive.org/example").unwrap()
        ));
    }
}
