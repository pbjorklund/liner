use serde_json::{json, Value};
use std::{collections::HashMap, process::Command, time::Duration};
use zbus::{proxy::CacheProperties, zvariant::OwnedValue, Connection, Proxy};

mod artwork;
mod credentials;
mod folder;
mod lyrics;
mod seek;
mod theme;
mod title_bar;
const SONE: &str = "org.mpris.MediaPlayer2.io.github.lullabyX.sone";

async fn player_proxy(bus: &Connection) -> zbus::Result<Proxy<'_>> {
    zbus::proxy::Builder::new(bus)
        .destination(SONE)?
        .path("/org/mpris/MediaPlayer2")?
        .interface("org.mpris.MediaPlayer2.Player")?
        .cache_properties(CacheProperties::No)
        .build()
        .await
}
async fn snapshot(bus: &Connection) -> zbus::Result<Value> {
    let player = player_proxy(bus).await?;
    let mut meta: HashMap<String, OwnedValue> = player.get_property("Metadata").await?;
    let art = meta
        .remove("mpris:artUrl")
        .and_then(|v| String::try_from(v).ok())
        .filter(|url| url.starts_with("https://"))
        .unwrap_or_default();
    let mut take = |key: &str| {
        meta.remove(key)
            .and_then(|v| String::try_from(v).ok())
            .unwrap_or_default()
    };
    let title = take("xesam:title");
    let url = take("xesam:url");
    let album = take("xesam:album");
    let date = take("xesam:contentCreated");
    if title.is_empty() {
        return Ok(Value::Null);
    }
    let artist = meta
        .remove("xesam:artist")
        .and_then(|v| Vec::<String>::try_from(v).ok())
        .unwrap_or_default()
        .join(", ");
    let album_artist = meta
        .remove("xesam:albumArtist")
        .and_then(|v| Vec::<String>::try_from(v).ok())
        .unwrap_or_default()
        .join(", ");
    let length = meta
        .remove("mpris:length")
        .and_then(|v| i64::try_from(v).ok())
        .unwrap_or_default();
    let position: i64 = player.get_property("Position").await?;
    let status: String = player.get_property("PlaybackStatus").await?;
    Ok(
        json!({"title":title,"artist":artist,"album":album,"albumArtist":album_artist,"date":date,"id":url,"art":art,"duration":length/1000,"position":position/1000,"playing":status=="Playing"}),
    )
}
#[tauri::command]
async fn playback(bus: tauri::State<'_, Connection>) -> Result<Value, String> {
    snapshot(&bus)
        .await
        .map_err(|_| "Waiting for SONE. Start a track to connect.".into())
}

#[tauri::command]
async fn genius(
    client: tauri::State<'_, reqwest::Client>,
    query: Option<String>,
    song: Option<u64>,
    overview: Option<u64>,
    album: Option<u64>,
) -> Result<Value, String> {
    let auth = credentials::token().await?;
    let request = |path: &str| {
        client
            .get(format!("https://api.genius.com/{path}"))
            .bearer_auth(&auth)
    };
    if let Some((kind, id)) = overview
        .map(|id| ("song", id))
        .or_else(|| album.map(|id| ("album", id)))
    {
        let data =
            send(request(&format!("{kind}s/{id}")).query(&[("text_format", "plain")])).await?;
        let item = &data[kind];
        if !item.is_object() {
            return Err(format!("Genius returned no {kind} details."));
        }
        let description = item["description"]["plain"]
            .as_str()
            .filter(|s| !s.trim().is_empty() && s.trim() != "?")
            .or_else(|| {
                item.pointer("/description_annotation/annotations/0/body/plain")
                    .and_then(Value::as_str)
            });
        return Ok(json!({
          "description":description,"url":item["url"],
          "albumId":item["album"]["id"],"albumName":item["album"]["name"],
          "date":item["release_date_for_display"].as_str().or_else(||item["release_date"].as_str()),"artist":item["artist"]["name"],"name":item["name"]
        }));
    }
    if let Some(q) = query {
        let data = send(request("search").query(&[("q", q)])).await?;
        return Ok(Value::Array(data["hits"].as_array().ok_or("Invalid search response")?.iter().filter_map(|hit|{
 let r=&hit["result"];Some(json!({"id":r["id"].as_u64()?,"title":r["title"].as_str()?,"artist":r["primary_artist"]["name"].as_str()?,"url":r["url"].as_str()?}))}).collect()));
    }
    let id = song.ok_or("Missing song ID")?;
    let mut notes = vec![];
    for page in 1..=20 {
        let data = send(request("referents").query(&[
            ("song_id", id.to_string()),
            ("text_format", "plain".into()),
            ("per_page", "50".into()),
            ("page", page.to_string()),
        ]))
        .await?;
        let rows = data["referents"]
            .as_array()
            .ok_or("Invalid annotation response")?;
        for row in rows {
            if row["classification"] == "description" {
                continue;
            }
            for a in row["annotations"].as_array().into_iter().flatten() {
                if let (Some(fragment), Some(body)) =
                    (row["fragment"].as_str(), a["body"]["plain"].as_str())
                {
                    notes.push(json!({"id":a["id"],"fragment":fragment,"body":body,"url":a["url"],"author":a["authors"][0]["user"]["name"]}));
                }
            }
        }
        if rows.len() < 50 {
            break;
        }
    }
    Ok(Value::Array(notes))
}
async fn send(request: reqwest::RequestBuilder) -> Result<Value, String> {
    let response = request
        .send()
        .await
        .map_err(|_| "Cannot reach Genius. Check your connection.")?;
    match response.status().as_u16() {
        200 => {}
        401 | 403 => return Err("Genius rejected access. Check your token.".into()),
        429 => return Err("Genius rate limit reached. Try again later.".into()),
        code => return Err(format!("Genius returned HTTP {code}.")),
    }
    let mut data = response
        .json::<Value>()
        .await
        .map_err(|_| "Unreadable Genius response")?;
    Ok(data["response"].take())
}
#[tauri::command]
fn open_genius(url: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "Invalid link")?;
    if parsed.scheme() != "https"
        || parsed.host_str() != Some("genius.com")
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("Only Genius links are allowed".into());
    }
    let mut child = Command::new("xdg-open")
        .env_remove("GENIUS_CLIENT_TOKEN")
        .arg(parsed.as_str())
        .spawn()
        .map_err(|_| "Cannot open your browser")?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}
fn http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .user_agent(lyrics::USER_AGENT)
        .build()
        .expect("Could not create the HTTP client")
}
fn main() {
    if std::env::args().any(|a| a == "--check-genius-keyring") {
        match credentials::status() {
            Ok(connected) => println!("Genius token saved: {connected}"),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1)
            }
        }
        return;
    }
    let bus = tauri::async_runtime::block_on(Connection::session())
        .expect("Liner needs a desktop D-Bus session");
    if std::env::args().any(|a| a == "--check-sone") {
        let result = tauri::async_runtime::block_on(snapshot(&bus)).expect("SONE unavailable");
        assert!(
            result["title"].is_string()
                && result["position"].is_number()
                && result["id"]
                    .as_str()
                    .is_some_and(|id| id.starts_with("tidal://track/"))
        );
        println!("SONE metadata and position verified");
        let client = http_client();
        let lyrics = tauri::async_runtime::block_on(lyrics::lookup(&client, result))
            .expect("LRCLIB lookup failed");
        let lines = lyrics["syncedLyrics"]
            .as_str()
            .expect("No synced lyrics")
            .lines()
            .count();
        println!("LRCLIB returned {lines} synced lines for this track");
        return;
    }
    let http = http_client();
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows[0].decorations = title_bar::startup();
    tauri::Builder::default()
        .manage(bus)
        .manage(http)
        .invoke_handler(tauri::generate_handler![
            playback,
            artwork::artwork,
            seek::seek,
            genius,
            credentials::has_token,
            open_genius,
            folder::library_folder,
            folder::scan_folder,
            lyrics::lrclib,
            theme::theme,
            title_bar::title_bar,
            credentials::set_secret
        ])
        .run(context)
        .expect("Could not start Liner");
}
