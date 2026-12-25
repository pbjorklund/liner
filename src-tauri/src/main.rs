#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]
use serde_json::{json, Value};
use std::time::Duration;
#[cfg(target_os = "linux")]
use std::{collections::HashMap, process::Command};
#[cfg(target_os = "linux")]
use zbus::{zvariant::OwnedValue, Connection};

mod artwork;
#[cfg(target_os = "linux")]
mod credentials;
#[cfg(not(target_os = "linux"))]
#[path = "native_credentials.rs"]
mod credentials;
#[cfg(target_os = "linux")]
mod folder;
mod login;
mod lyrics;
#[cfg(target_os = "linux")]
mod players;
#[cfg(target_os = "linux")]
mod seek;
#[cfg(target_os = "linux")]
mod theme;
#[cfg(target_os = "linux")]
mod title_bar;
#[cfg(target_os = "linux")]
use players::SONE;

#[cfg(target_os = "linux")]
async fn snapshot(bus: &Connection, name: &str) -> zbus::Result<Value> {
    let player = players::player_proxy(bus, name).await?;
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
#[cfg(target_os = "linux")]
#[tauri::command]
fn tv_fullscreen(window: tauri::WebviewWindow, enabled: bool) -> Result<bool, String> {
    let previous = window.is_fullscreen().map_err(|e| e.to_string())?;
    if enabled != previous {
        window.set_fullscreen(enabled).map_err(|e| e.to_string())?;
    }
    Ok(previous)
}

#[cfg(target_os = "linux")]
#[tauri::command]
async fn playback(
    bus: tauri::State<'_, Connection>,
    player: Option<String>,
) -> Result<Value, String> {
    let (name, label) = players::select(&bus, player.as_deref()).await?;
    snapshot(&bus, &name)
        .await
        .map(|mut track| {
            track["player"] = json!(name);
            track["source"] = json!(label);
            track
        })
        .map_err(|_| format!("Waiting for {label}. Start a track to connect."))
}
#[cfg(target_os = "linux")]
#[tauri::command]
async fn players(bus: tauri::State<'_, Connection>) -> Result<Vec<Value>, String> {
    players::list_players(&bus).await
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
          "duration":item["duration"].as_f64().filter(|d| *d>0.0).map(|d| (d*1000.0).round() as u64),
          "albumId":item["album"]["id"],"albumName":item["album"]["name"],
          "cover": item["album"]["cover_art_url"], "albumArtist": item["album"]["artist"]["name"],
          "date":item["release_date_for_display"].as_str().or_else(||item["release_date"].as_str()),"artist":item["artist"]["name"],"name":item["name"]
        }));
    }
    if let Some(q) = query {
        return search(request("search"), &q).await;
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
        append_notes(&mut notes, rows);
        if rows.len() < 50 {
            break;
        }
    }
    Ok(Value::Array(notes))
}
fn append_notes(notes: &mut Vec<Value>, rows: &[Value]) {
    for row in rows {
        if row["classification"] == "description" {
            continue;
        }
        for a in row["annotations"].as_array().into_iter().flatten() {
            if let (Some(fragment), Some(body)) =
                (row["fragment"].as_str(), a["body"]["plain"].as_str())
            {
                notes.push(json!({
                    "id":a["id"],"fragment":fragment,"body":body,"url":a["url"],
                    "author":a["authors"][0]["user"]["name"],
                    "votes":a["votes_total"].as_i64(),
                    "state":a["state"].as_str(),
                    "verified":a["verified"] == true
                }));
            }
        }
    }
}

#[test]
fn annotation_credits_belong_to_the_note_not_the_passage() {
    let mut notes = Vec::new();
    let rows = [
        json!({"fragment":"Gate", "classification":"verified", "annotations":[
            {"id":1,"body":{"plain":"First"},"votes_total":-3,"state":"accepted","verified":false},
            {"id":2,"body":{"plain":"Second"},"votes_total":0,"state":"verified","verified":true},
            {"id":3,"body":{"plain":"Third"},"votes_total":"1","verified":"true"}
        ]}),
    ];
    append_notes(&mut notes, &rows);
    assert_eq!(notes.len(), 3);
    assert_eq!(notes[0]["votes"], -3);
    assert_eq!(notes[0]["state"], "accepted");
    assert_eq!(notes[0]["verified"], false);
    assert_eq!(notes[1]["votes"], 0);
    assert_eq!(notes[1]["verified"], true);
    assert!(notes[2]["state"].is_null());
    assert!(notes[2]["votes"].is_null());
    assert_eq!(notes[2]["verified"], false);
}

async fn search(request: reqwest::RequestBuilder, query: &str) -> Result<Value, String> {
    let data = send(request.query(&[("q", query)])).await?;
    let hits = data["hits"].as_array().ok_or("Invalid search response")?;
    let songs = hits
        .iter()
        .filter_map(|hit| song_card(&hit["result"]))
        .collect();
    Ok(Value::Array(songs))
}

fn song_card(song: &Value) -> Option<Value> {
    Some(json!({
        "id":song["id"].as_u64()?, "title":song["title"].as_str()?,
        "artist":song["primary_artist"]["name"].as_str()?, "url":song["url"].as_str()?
    }))
}

#[cfg(target_os = "linux")]
#[tauri::command]
async fn genius_album_tracks(
    client: tauri::State<'_, reqwest::Client>,
    album: u64,
) -> Result<Value, String> {
    let token = credentials::token().await?;
    let mut tracks = Vec::new();
    let mut page = 1;
    for _ in 0..20 {
        let reply = send(
            client
                .get(format!("https://api.genius.com/albums/{album}/tracks"))
                .bearer_auth(&token)
                .query(&[("page", page), ("per_page", 50)]),
        )
        .await?;
        let rows = reply["tracks"]
            .as_array()
            .ok_or("Album track list unavailable.")?;
        tracks.extend(rows.iter().filter_map(|row| song_card(&row["song"])));
        let Some(next) = reply["next_page"].as_u64().filter(|n| *n > page) else {
            break;
        };
        page = next;
    }
    Ok(Value::Array(tracks))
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
    launch_browser(parsed)
}
fn launch_browser(parsed: reqwest::Url) -> Result<(), String> {
    #[cfg(not(target_os = "linux"))]
    return open::that_detached(parsed.as_str()).map_err(|_| "Cannot open your browser".into());
    #[cfg(target_os = "linux")]
    {
        let mut child = Command::new("xdg-open")
            .env_remove("GENIUS_CLIENT_TOKEN")
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .arg(parsed.as_str())
            .spawn()
            .map_err(|_| "Cannot open your browser")?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    }
}
async fn validate_token(client: &reqwest::Client, value: &str) -> Result<(), String> {
    if !value.is_empty() {
        if value.len() > 2048 || !value.bytes().all(|c| c.is_ascii_graphic()) {
            return Err("Check the token format.".into());
        }
        // Verify a fixed public search before replacing an existing credential.
        let result = send(
            client
                .get("https://api.genius.com/search?q=Liner")
                .bearer_auth(value),
        )
        .await?;
        if !result["hits"].is_array() {
            return Err("Could not verify the token. Nothing was saved.".into());
        }
    }

    Ok(())
}
fn http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .user_agent("Liner/0.1.0 (https://github.com/pbjorklund/liner)")
        .build()
        .expect("Could not create the HTTP client")
}
fn reader() {
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows[0].url = tauri::WebviewUrl::App("reader.html".into());
    tauri::Builder::default()
        .manage(http_client())
        .invoke_handler(tauri::generate_handler![
            artwork::artwork,
            lyrics::lrclib,
            genius,
            credentials::has_token,
            credentials::set_secret,
            login::sign_in,
            login::sign_in_ready,
            login::cancel_sign_in,
            open_genius
        ])
        .run(context)
        .expect("Could not start Liner reader");
}
#[cfg(not(target_os = "linux"))]
fn main() {
    reader()
}
#[cfg(target_os = "linux")]
fn main() {
    if std::env::args().any(|a| a == "--reader") || cfg!(target_arch = "aarch64") {
        return reader();
    }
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
        let result =
            tauri::async_runtime::block_on(snapshot(&bus, SONE)).expect("SONE unavailable");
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
            players,
            tv_fullscreen,
            artwork::artwork,
            seek::seek,
            genius,
            genius_album_tracks,
            credentials::has_token,
            login::sign_in,
            login::sign_in_ready,
            login::cancel_sign_in,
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
