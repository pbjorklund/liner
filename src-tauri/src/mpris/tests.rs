use super::*;
use crate::{seek::seek_in, test_bus::Bus};
use std::sync::{Arc, Mutex};
use zbus::zvariant::{ObjectPath, Value as Field};

const NAME: &str = "org.mpris.MediaPlayer2.chromium.instance1";
const TAB: &str = "/org/chromium/MediaPlayer2/TrackList/TrackA";
const OTHER: &str = "/org/chromium/MediaPlayer2/TrackList/TrackB";
const ENDPOINT: &str = "/org/mpris/MediaPlayer2";

struct Song {
    title: &'static str,
    path: Option<&'static str>,
    url: Option<&'static str>,
    playing: &'static str,
    position: i64,
    seekable: bool,
    seeks: Vec<(String, i64)>,
}

impl Default for Song {
    fn default() -> Self {
        Self {
            title: "Half Past Two",
            path: Some(TAB),
            url: None,
            playing: "Playing",
            position: 4_567_890,
            seekable: true,
            seeks: Vec::new(),
        }
    }
}

type State = Arc<Mutex<Song>>;
struct Browser(State);
#[zbus::interface(name = "org.mpris.MediaPlayer2.Player")]
impl Browser {
    #[zbus(property)]
    fn playback_status(&self) -> String {
        self.0.lock().unwrap().playing.to_owned()
    }
    #[zbus(property)]
    fn metadata(&self) -> HashMap<&str, Field<'_>> {
        let song = self.0.lock().unwrap();
        let mut fields = HashMap::from([
            ("xesam:title", Field::from(song.title)),
            ("xesam:artist", Field::from(vec!["North Loop"])),
            ("xesam:album", Field::from("Night Service")),
            ("mpris:length", Field::from(100_000_000i64)),
            ("xesam:audioBPM", Field::from(96i32)),
            ("mpris:artUrl", Field::from("file:///private/cover.png")),
        ]);
        if let Some(path) = song.path {
            fields.insert(
                "mpris:trackid",
                Field::from(ObjectPath::try_from(path).unwrap()),
            );
        }
        if let Some(url) = song.url {
            fields.insert("xesam:url", Field::from(url));
        }
        fields
    }
    #[zbus(property)]
    fn position(&self) -> i64 {
        self.0.lock().unwrap().position
    }
    #[zbus(property)]
    fn can_seek(&self) -> bool {
        self.0.lock().unwrap().seekable
    }
    // Like a browser, record any request, even one targeting an obsolete path.
    fn set_position(&self, id: ObjectPath<'_>, position: i64) {
        let mut song = self.0.lock().unwrap();
        song.seeks.push((id.to_string(), position));
        song.position = position;
    }
}

async fn publish(bus: &Bus, state: &State) -> Connection {
    bus.builder()
        .name(NAME)
        .unwrap()
        .serve_at(ENDPOINT, Browser(state.clone()))
        .unwrap()
        .build()
        .await
        .unwrap()
}

async fn sample(bus: &Connection) -> Value {
    playback(bus, &Selector::default(), Some(NAME))
        .await
        .unwrap()
}

#[test]
fn chromium_seeks_without_a_url_and_rejects_stale_clicks() {
    tauri::async_runtime::block_on(async {
        let session = Bus::new();
        let state = State::default();
        let server = publish(&session, &state).await;
        let bus = session.builder().build().await.unwrap();
        let song = playback(&bus, &Selector::default(), None).await.unwrap();
        assert_eq!(song["player"], NAME);
        assert_eq!(song["artist"], "North Loop");
        assert_eq!(song["title"], "Half Past Two");
        assert_eq!(song["album"], "Night Service");
        assert_eq!(song["duration"], 100_000);
        assert_eq!(song["bpm"], 96);
        assert_eq!(song["position"], 4567);
        assert_eq!(song["positionKnown"], true);
        assert_eq!(song["playing"], true);
        assert_eq!(song["id"], "");
        assert_eq!(song["art"], "");
        assert!(song["session"].is_string());
        let key = song["seekKey"].as_str().unwrap();
        state.lock().unwrap().playing = "Paused";
        seek_in(&bus, NAME, key, 33000).await.unwrap();
        let paused = sample(&bus).await;
        assert_eq!(paused["playing"], false);
        assert_eq!(paused["position"], 33000);
        assert_eq!(paused["seekKey"], key);
        state.lock().unwrap().title = "Westbound";
        assert!(seek_in(&bus, NAME, key, 5000).await.is_err());
        let next = sample(&bus).await;
        assert_eq!(next["title"], "Westbound");
        assert_eq!(next["session"], song["session"]);
        assert_ne!(next["seekKey"], key);
        let current = next["seekKey"].as_str().unwrap();
        state.lock().unwrap().path = Some(OTHER);
        assert_ne!(sample(&bus).await["session"], song["session"]);
        assert!(seek_in(&bus, NAME, current, 5000).await.is_err());
        state.lock().unwrap().path = Some(TAB);
        server.release_name(NAME).await.unwrap();
        assert!(sample(&bus).await.is_null());
        let _replacement = publish(&session, &state).await;
        assert!(seek_in(&bus, NAME, current, 5000).await.is_err());
        assert_eq!(
            state.lock().unwrap().seeks,
            vec![(TAB.to_owned(), 33_000_000)]
        );
    });
}

#[test]
fn firefox_follows_the_site_without_disclosing_the_page_or_reusing_a_seek_target() {
    tauri::async_runtime::block_on(async {
        let session = Bus::new();
        let state = Arc::new(Mutex::new(Song {
            path: Some(FIREFOX),
            url: Some("https://music.example/album/1?private=one#details"),
            ..Song::default()
        }));
        let _server = publish(&session, &state).await;
        let bus = session.builder().build().await.unwrap();
        let first = sample(&bus).await;
        assert_eq!(first["id"], "");
        assert!(first["session"].is_string());
        for private in ["music.example", "private", "album/1", "#details", FIREFOX] {
            assert!(!first.to_string().contains(private));
        }
        state.lock().unwrap().url = Some("https://music.example/album/2");
        let second = sample(&bus).await;
        assert_eq!(second["session"], first["session"]);
        assert!(seek_in(&bus, NAME, first["seekKey"].as_str().unwrap(), 10)
            .await
            .is_err());
        seek_in(&bus, NAME, second["seekKey"].as_str().unwrap(), 500)
            .await
            .unwrap();
        state.lock().unwrap().url = Some("https://radio.example/album/2");
        assert_ne!(sample(&bus).await["session"], second["session"]);
        assert!(
            seek_in(&bus, NAME, second["seekKey"].as_str().unwrap(), 700)
                .await
                .is_err()
        );
        assert_eq!(
            state.lock().unwrap().seeks,
            vec![(FIREFOX.to_owned(), 500_000)]
        );
    });
}

#[test]
fn incomplete_or_stopped_sessions_do_not_invent_playback_or_seek() {
    tauri::async_runtime::block_on(async {
        let session = Bus::new();
        let state = Arc::new(Mutex::new(Song {
            position: -1,
            path: None,
            ..Song::default()
        }));
        let _server = publish(&session, &state).await;
        let bus = session.builder().build().await.unwrap();
        let unknown = sample(&bus).await;
        assert_eq!(unknown["positionKnown"], false);
        assert!(
            seek_in(&bus, NAME, unknown["seekKey"].as_str().unwrap(), 500)
                .await
                .is_err()
        );
        state.lock().unwrap().path = Some(NO_TRACK);
        assert!(sample(&bus).await.is_null());
        state.lock().unwrap().path = Some(TAB);
        let song = sample(&bus).await;
        let key = song["seekKey"].as_str().unwrap();
        state.lock().unwrap().seekable = false;
        assert!(seek_in(&bus, NAME, key, 500).await.is_err());
        state.lock().unwrap().seekable = true;
        state.lock().unwrap().playing = "Stopped";
        assert!(sample(&bus).await.is_null());
        assert!(seek_in(&bus, NAME, key, 500).await.is_err());
        state.lock().unwrap().playing = "Playing";
        state.lock().unwrap().title = "  ";
        assert!(sample(&bus).await.is_null());
        assert!(state.lock().unwrap().seeks.is_empty());
    });
}

#[test]
fn only_provider_recordings_can_supply_a_persistent_id() {
    for id in ["tidal://track/42", "spotify:track:AbC01"] {
        assert_eq!(recording_id(id), id);
    }
    for url in [
        "file:///private/music",
        "https://music.example/track/1",
        "tidal://track/42?key=one",
        "spotify:track:",
    ] {
        assert_eq!(recording_id(url), "");
    }
}
