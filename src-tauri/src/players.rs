//! Following a desktop player: SONE by default, or any other player that
//! publishes its playback to the session bus (MPRIS).
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use zbus::{proxy::CacheProperties, Connection, Proxy};

pub const SONE: &str = "org.mpris.MediaPlayer2.io.github.lullabyX.sone";
const PREFIX: &str = "org.mpris.MediaPlayer2.";
const PATH: &str = "/org/mpris/MediaPlayer2";

/// Only a well-formed media player name is accepted. Anything else keeps SONE.
pub fn player_name(selected: Option<&str>) -> String {
    selected
        .filter(|name| (PREFIX.len() + 1..=200).contains(&name.len()))
        .filter(|name| name.starts_with(PREFIX))
        .filter(|name| !name.contains(".."))
        .filter(|name| {
            name[PREFIX.len()..]
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c))
        })
        .unwrap_or(SONE)
        .to_owned()
}

pub async fn player_proxy<'a>(bus: &'a Connection, name: &str) -> zbus::Result<Proxy<'a>> {
    zbus::proxy::Builder::new(bus)
        .destination(name.to_owned())?
        .path(PATH)?
        .interface("org.mpris.MediaPlayer2.Player")?
        .cache_properties(CacheProperties::No)
        .build()
        .await
}

/// The player's root interface, for properties outside the Player interface.
async fn player_root<'a>(bus: &'a Connection, name: &str) -> zbus::Result<Proxy<'a>> {
    zbus::proxy::Builder::new(bus)
        .destination(name.to_owned())?
        .path(PATH)?
        .interface("org.mpris.MediaPlayer2")?
        .cache_properties(CacheProperties::No)
        .build()
        .await
}

/// The name a player shows in the desktop's media controls.
pub async fn identity(bus: &Connection, name: &str) -> String {
    if name == SONE {
        return "SONE".into();
    }
    let short = name.trim_start_matches(PREFIX).to_owned();
    match player_root(bus, name).await {
        Ok(proxy) => proxy.get_property::<String>("Identity").await.ok(),
        Err(_) => None,
    }
    .filter(|id| !id.trim().is_empty() && id.chars().all(|c| !c.is_control()))
    .unwrap_or(short)
}

/// The session bus daemon, for listing which players are present.
async fn daemon(bus: &Connection) -> zbus::Result<Proxy<'_>> {
    zbus::proxy::Builder::new(bus)
        .destination("org.freedesktop.DBus")?
        .path("/org/freedesktop/DBus")?
        .interface("org.freedesktop.DBus")?
        .cache_properties(CacheProperties::No)
        .build()
        .await
}

/// Every media player on the session bus, with its name and whether it plays.
async fn scan(bus: &Connection) -> Result<Vec<(String, String, bool)>, String> {
    let daemon = daemon(bus)
        .await
        .map_err(|_| "No desktop session bus.".to_owned())?;
    let names: Vec<String> = daemon.call("ListNames", &()).await.unwrap_or_default();
    let mut found = vec![];
    for name in names {
        if name != player_name(Some(&name)) {
            continue;
        }
        let status: Result<String, _> = async {
            player_proxy(bus, &name)
                .await?
                .get_property::<String>("PlaybackStatus")
                .await
        }
        .await;
        found.push((
            name.clone(),
            identity(bus, &name).await,
            status.as_deref() == Ok("Playing"),
        ));
    }
    Ok(found)
}

type Scan = (Instant, Vec<(String, String, bool)>);

#[derive(Default)]
struct Auto {
    /// When each player was first seen playing in this run.
    started: Vec<(String, Instant)>,
    /// The player followed last, kept while it only pauses.
    last: Option<String>,
    /// Players scanned a moment ago, to avoid asking the bus on every poll.
    scan: Option<Scan>,
}
static AUTO: Mutex<Auto> = Mutex::new(Auto {
    started: Vec::new(),
    last: None,
    scan: None,
});

/// The player to follow and its display name. An explicit choice always wins.
/// Otherwise follow the player that started playing last, keep following it
/// through pauses, and give it up when another player starts playing.
pub async fn select(bus: &Connection, chosen: Option<&str>) -> Result<(String, String), String> {
    let cached = AUTO.lock().unwrap_or_else(|e| e.into_inner()).scan.clone();
    let scanned = match cached {
        Some((at, list)) if at.elapsed() < Duration::from_millis(500) => list,
        _ => {
            let list = scan(bus).await?;
            AUTO.lock().unwrap_or_else(|e| e.into_inner()).scan =
                Some((Instant::now(), list.clone()));
            list
        }
    };
    let name = {
        let mut auto = AUTO.lock().unwrap_or_else(|e| e.into_inner());
        let on_bus = |name: &str| scanned.iter().any(|(n, _, _)| n == name);
        let playing = |name: &str| scanned.iter().any(|(n, _, p)| n == name && *p);
        auto.started.retain(|(name, _)| on_bus(name));
        for (name, _, is_playing) in &scanned {
            if *is_playing && !auto.started.iter().any(|(n, _)| n == name) {
                auto.started.push((name.clone(), Instant::now()));
            }
        }
        let name = chosen.map(|name| player_name(Some(name))).or_else(|| {
            auto.started
                .iter()
                .filter(|(name, _)| playing(name))
                .max_by_key(|(_, at)| *at)
                .map(|(name, _)| name.clone())
                .or_else(|| auto.last.clone().filter(|name| on_bus(name)))
        });
        auto.last = name.clone();
        name
    };
    match name {
        Some(name) => Ok((name.clone(), identity(bus, &name).await)),
        None => Err("Nothing is playing. Start a track in any player.".into()),
    }
}

/// Other players currently publishing playback, with their display names.
pub async fn list_players(bus: &Connection) -> Result<Vec<Value>, String> {
    let daemon = daemon(bus)
        .await
        .map_err(|_| "No desktop session bus.".to_owned())?;
    let names: Vec<String> = daemon.call("ListNames", &()).await.unwrap_or_default();
    let mut list = vec![];
    for name in names {
        if name == SONE || name != player_name(Some(&name)) {
            continue;
        }
        list.push(json!({"name":name,"label":identity(bus, &name).await}));
    }
    list.sort_by(|a, b| a["label"].as_str().cmp(&b["label"].as_str()));
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex as StdMutex};
    use zbus::zvariant::{OwnedValue, Str, Value};

    #[test]
    fn only_well_formed_player_names_are_accepted() {
        assert_eq!(player_name(None), SONE);
        for bad in [
            "org.fpris.MediaPlayer2.x",
            "org.mpris.MediaPlayer2.",
            "org.mpris.MediaPlayer2.x/y",
            "org.mpris.MediaPlayer2.x..y",
            "org.mpris.MediaPlayer2.x y",
        ] {
            assert_eq!(player_name(Some(bad)), SONE, "{bad}");
        }
        assert_eq!(player_name(Some(&"a".repeat(300))), SONE);
        let good = "org.mpris.MediaPlayer2.com.spotify.Client";
        assert_eq!(player_name(Some(good)), good);
    }

    type Flag = Arc<StdMutex<bool>>;
    struct Root(&'static str);
    #[zbus::interface(name = "org.mpris.MediaPlayer2")]
    impl Root {
        #[zbus(property)]
        fn identity(&self) -> String {
            self.0.into()
        }
    }
    struct Player(Flag);
    #[zbus::interface(name = "org.mpris.MediaPlayer2.Player")]
    impl Player {
        #[zbus(property)]
        fn playback_status(&self) -> String {
            if *self.0.lock().unwrap() {
                "Playing"
            } else {
                "Paused"
            }
            .into()
        }
        #[zbus(property)]
        fn position(&self) -> i64 {
            20_000_000
        }
        #[zbus(property)]
        fn metadata(&self) -> HashMap<String, OwnedValue> {
            HashMap::from([
                (
                    "xesam:title".into(),
                    OwnedValue::try_from(Value::from(Str::from("Half Past Two"))).unwrap(),
                ),
                ("mpris:length".into(), OwnedValue::from(203_000_000i64)),
            ])
        }
    }
    async fn serve(name: &'static str, label: &'static str, flag: Flag) -> zbus::Connection {
        zbus::connection::Builder::session()
            .unwrap()
            .name(name)
            .unwrap()
            .serve_at(PATH, Root(label))
            .unwrap()
            .serve_at(PATH, Player(flag))
            .unwrap()
            .build()
            .await
            .unwrap()
    }
    const FIRST: &str = "org.mpris.MediaPlayer2.org.liner.first";
    const SECOND: &str = "org.mpris.MediaPlayer2.org.liner.second";
    fn reset() {
        *AUTO.lock().unwrap() = Auto::default();
    }
    fn pick(list: &[serde_json::Value], name: &str) -> bool {
        list.iter().any(|p| p["name"] == name)
    }

    #[test]
    fn the_player_that_started_last_wins_and_stays_through_pauses() {
        tauri::async_runtime::block_on(async {
            reset();
            let first = Arc::new(StdMutex::new(false));
            let second = Arc::new(StdMutex::new(false));
            let _a = serve(FIRST, "First player", first.clone()).await;
            let _b = serve(SECOND, "Second player", second.clone()).await;
            let bus = Connection::session().await.unwrap();
            assert!(select(&bus, None).await.is_err());
            let list = list_players(&bus).await.unwrap();
            assert!(pick(&list, FIRST) && pick(&list, SECOND), "{list:?}");

            *first.lock().unwrap() = true;
            AUTO.lock().unwrap().scan = None;
            assert_eq!(select(&bus, None).await.unwrap().1, "First player");

            *second.lock().unwrap() = true;
            AUTO.lock().unwrap().scan = None;
            let (name, label) = select(&bus, None).await.unwrap();
            assert_eq!((name.as_str(), label.as_str()), (SECOND, "Second player"));

            *second.lock().unwrap() = false;
            AUTO.lock().unwrap().scan = None;
            assert_eq!(
                select(&bus, None).await.unwrap().0,
                FIRST,
                "the one still playing takes over"
            );
            *first.lock().unwrap() = false;
            AUTO.lock().unwrap().scan = None;
            assert_eq!(
                select(&bus, None).await.unwrap().0,
                FIRST,
                "a paused player is kept until another plays"
            );
            drop(_a);
            AUTO.lock().unwrap().scan = None;
            assert!(select(&bus, None).await.is_err(), "nothing left to follow");
            assert_eq!(
                select(&bus, Some(FIRST)).await.unwrap().0,
                FIRST,
                "an explicit choice wins"
            );
            assert_eq!(identity(&bus, SONE).await, "SONE");
        });
    }
}
