use reqwest::{redirect, Client, Url};
use serde_json::Value;
use std::time::{Duration, Instant};
use tokio::{sync::Mutex, time::sleep};

const MB: &str = "https://musicbrainz.org/ws/2/";
fn endpoint(action: &str, value: &str) -> Result<Url, String> {
    let id = value.len() == 36
        && value.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        });
    let mut url = match action {
        "groups" if value.len() <= 1024 => Url::parse(&format!("{MB}release-group/")),
        "links" if id => Url::parse(&format!(
            "{MB}release/?fmt=json&limit=100&inc=artist-credits+url-rels&release-group={value}"
        )),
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
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            matches!(
                host,
                "musicbrainz.org" | "coverartarchive.org" | "archive.org"
            ) || host.ends_with(".archive.org")
        })
}
// All MusicBrainz actions, including retries, share one per-process budget.
// A server cooldown blocks new searches, not requests to Cover Art Archive.
#[derive(Default)]
struct Schedule {
    last: Option<Instant>,
    cooldown: Option<(Instant, u16)>,
}
impl Schedule {
    fn delay(&self, now: Instant) -> Result<Duration, String> {
        if let Some((until, code)) = self.cooldown.filter(|(at, _)| *at > now) {
            return Err(failure(code, Some((until - now).as_secs() + 1)));
        }
        Ok(self.last.map_or(Duration::ZERO, |at| {
            Duration::from_millis(1100).saturating_sub(now.saturating_duration_since(at))
        }))
    }
}
static SCHEDULE: Mutex<Schedule> = Mutex::const_new(Schedule {
    last: None,
    cooldown: None,
});

// Keep the turn until the response headers arrive. A queued lookup must see
// a rate limit before it sends its own request.
async fn throttle() -> Result<tokio::sync::MutexGuard<'static, Schedule>, String> {
    let mut schedule = SCHEDULE.lock().await;
    sleep(schedule.delay(Instant::now())?).await;
    schedule.last = Some(Instant::now());
    Ok(schedule)
}
pub(crate) fn retry_after(value: &str) -> Option<u64> {
    value.parse().ok().or_else(|| {
        let date = httpdate::parse_http_date(value).ok()?;
        Some(
            date.duration_since(std::time::SystemTime::now())
                .unwrap_or_default()
                .as_secs()
                + 1,
        )
    })
}
fn failure(code: u16, wait: Option<u64>) -> String {
    let message = format!("Artwork lookup returned HTTP {code}.");
    wait.map_or_else(
        || message.clone(),
        |seconds| format!("{message} Retry after: {seconds}"),
    )
}
fn backoff(code: u16, wait: Option<u64>, attempt: u8) -> Option<u64> {
    if code != 503 || attempt > 0 {
        return None;
    }
    let delay = wait.unwrap_or(2).max(2);
    (delay <= 10).then_some(delay)
}
async fn fetch(client: &Client, url: &Url) -> Result<reqwest::Response, String> {
    let musicbrainz = url.host_str() == Some("musicbrainz.org");
    for attempt in 0..=1 {
        let schedule = if musicbrainz {
            Some(throttle().await?)
        } else {
            None
        };
        let response = client
            .get(url.clone())
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    "Artwork lookup timed out"
                } else {
                    "Cannot reach artwork service"
                }
            })?;
        let code = response.status().as_u16();
        if response.status().is_success() || code == 404 {
            return Ok(response);
        }
        let wait = response
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(retry_after);
        if let Some(mut schedule) = schedule {
            if matches!(code, 429 | 503) {
                let now = Instant::now();
                let delay = Duration::from_secs(wait.unwrap_or(2).max(1));
                let until = now
                    .checked_add(delay)
                    .unwrap_or_else(|| now + Duration::from_secs(u32::MAX.into()));
                schedule.cooldown = Some((until, code));
            }
        }
        let Some(delay) = backoff(code, wait, attempt) else {
            return Err(failure(code, wait));
        };
        drop(response);
        sleep(Duration::from_secs(delay)).await;
    }
    Err("Artwork lookup interrupted".into())
}
#[tauri::command]
pub async fn artwork(action: String, value: String) -> Result<Value, String> {
    let url = endpoint(&action, &value)?;
    let client = Client::builder()
        .user_agent(crate::USER_AGENT)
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
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        if error.is_timeout() {
            "Artwork lookup timed out"
        } else {
            "Incomplete artwork listing"
        }
    })? {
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
    fn respect_provider_cooldowns_and_only_retry_short_service_failures_once() {
        assert_eq!(backoff(503, Some(3), 0), Some(3));
        assert_eq!(backoff(503, Some(3), 1), None);
        assert_eq!(backoff(503, Some(30), 0), None);
        assert_eq!(backoff(429, None, 0), None);
        assert_eq!(retry_after("15"), Some(15));
        assert!(retry_after("not a delay").is_none());
        assert_eq!(retry_after("Wed, 21 Oct 2015 07:28:00 GMT"), Some(1));
        let now = Instant::now();
        let mut schedule = Schedule {
            last: Some(now),
            cooldown: None,
        };
        assert_eq!(schedule.delay(now).unwrap(), Duration::from_millis(1100));
        schedule.cooldown = Some((now + Duration::from_secs(8), 429));
        assert!(schedule.delay(now).unwrap_err().contains("HTTP 429"));
        assert_eq!(
            schedule.delay(now + Duration::from_secs(9)).unwrap(),
            Duration::ZERO
        );
    }
    #[test]
    fn links_only_request_release_metadata_from_musicbrainz() {
        let id = "10000000-0000-4000-8000-000000000001";
        let url = endpoint("links", id).unwrap();
        assert_eq!(url.host_str(), Some("musicbrainz.org"));
        assert_eq!(url.path(), "/ws/2/release/");
        assert!(url
            .query_pairs()
            .any(|(k, v)| k == "inc" && v == "artist-credits url-rels"));
        assert!(endpoint("links", &"-".repeat(36)).is_err());
        assert!(endpoint("links", "../album").is_err());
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
