//! Follow the most recently started MPRIS player unless the listener chose one.
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::async_runtime::Mutex;
use zbus::{fdo::DBusProxy, names::WellKnownName, proxy::CacheProperties, Connection, Proxy};

pub const SONE: &str = "org.mpris.MediaPlayer2.io.github.lullabyX.sone";
const PREFIX: &str = "org.mpris.MediaPlayer2.";
const PATH: &str = "/org/mpris/MediaPlayer2";

pub fn valid_name(name: &str) -> bool {
    name.starts_with(PREFIX) && WellKnownName::try_from(name).is_ok()
}

/// Resolve an existing player, never start an absent app or send a command to
/// a new process which took over the same name partway through a request.
pub async fn owner(bus: &Connection, name: &str) -> zbus::Result<String> {
    if !valid_name(name) {
        return Err(zbus::Error::InvalidField);
    }
    let daemon = DBusProxy::new(bus).await?;
    Ok(daemon.get_name_owner(name.try_into()?).await?.to_string())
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
async fn identity(bus: &Connection, name: &str, owner: &str) -> String {
    if name == SONE {
        return "SONE".into();
    }
    let short = name.trim_start_matches(PREFIX).to_owned();
    match player_root(bus, owner).await {
        Ok(proxy) => proxy.get_property::<String>("Identity").await.ok(),
        Err(_) => None,
    }
    .filter(|id| !id.trim().is_empty() && id.chars().all(|c| !c.is_control()))
    .unwrap_or(short)
}

async fn names(bus: &Connection) -> Result<Vec<String>, String> {
    let daemon = DBusProxy::new(bus)
        .await
        .map_err(|_| "No desktop session bus.")?;
    let names = daemon
        .list_names()
        .await
        .map_err(|_| "Cannot list desktop players.")?;
    Ok(names
        .into_iter()
        .filter(|n| valid_name(n.as_str()))
        .map(|n| n.to_string())
        .collect())
}

#[derive(Clone)]
pub struct Source {
    pub name: String,
    pub owner: String,
    pub label: String,
}

async fn source(bus: &Connection, name: &str) -> Option<Source> {
    let owner = owner(bus, name).await.ok()?;
    let label = identity(bus, name, &owner).await;
    Some(Source {
        name: name.into(),
        owner,
        label,
    })
}

struct Candidate {
    source: Source,
    playing: bool,
}

async fn scan(bus: &Connection) -> Result<Vec<Candidate>, String> {
    let mut found = Vec::new();
    for name in names(bus).await? {
        let Some(source) = source(bus, &name).await else {
            continue;
        };
        let Ok(player) = player_proxy(bus, &source.owner).await else {
            continue;
        };
        let status = player.get_property::<String>("PlaybackStatus").await;
        if let Ok(status @ ("Playing" | "Paused")) = status.as_deref() {
            found.push(Candidate {
                source,
                playing: status == "Playing",
            });
        }
    }
    Ok(found)
}

#[derive(Default)]
struct Auto {
    // Oldest to newest. A resume is a new start, not a duplicate poll.
    playing: Vec<String>,
    last: Option<String>,
    scan: Option<(Instant, Vec<Candidate>)>,
}

impl Auto {
    fn current(&mut self) -> Option<Source> {
        let (_, candidates) = self.scan.as_ref()?;
        self.playing.retain(|owner| {
            candidates
                .iter()
                .any(|c| c.playing && c.source.owner == *owner)
        });
        for candidate in candidates.iter().filter(|c| c.playing) {
            if !self.playing.contains(&candidate.source.owner) {
                self.playing.push(candidate.source.owner.clone());
            }
        }
        let owner = self.playing.last().or(self.last.as_ref())?;
        let source = candidates
            .iter()
            .find(|c| c.source.owner == *owner)
            .map(|c| c.source.clone());
        self.last = source.as_ref().map(|s| s.owner.clone());
        source
    }
}

#[derive(Default)]
pub struct Selector(Mutex<Auto>);

impl Selector {
    pub async fn select(
        &self,
        bus: &Connection,
        chosen: Option<&str>,
    ) -> Result<Option<Source>, String> {
        if let Some(name) = chosen {
            return Ok(source(bus, name).await);
        }
        let mut auto = self.0.lock().await;
        if auto
            .scan
            .as_ref()
            .is_none_or(|(at, _)| at.elapsed() >= Duration::from_millis(450))
        {
            let list = scan(bus).await?;
            auto.scan = Some((Instant::now(), list));
        }
        Ok(auto.current())
    }
}

/// SONE has a permanent option. Other players appear when they publish.
pub async fn list_players(bus: &Connection) -> Result<Vec<Value>, String> {
    let mut list = Vec::new();
    for name in names(bus).await?.into_iter().filter(|n| n != SONE) {
        if let Some(player) = source(bus, &name).await {
            list.push(json!({"name":name,"label":player.label}));
        }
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
        assert!(valid_name(SONE));
        for bad in [
            "org.fpris.MediaPlayer2.x",
            "org.mpris.MediaPlayer2.",
            "org.mpris.MediaPlayer2.x/y",
            "org.mpris.MediaPlayer2.x..y",
            "org.mpris.MediaPlayer2.x y",
            "org.mpris.MediaPlayer2.1",
            "org.mpris.MediaPlayer2.x.",
        ] {
            assert!(!valid_name(bad), "{bad}");
        }
        assert!(!valid_name(&format!("{PREFIX}{}", "a".repeat(300))));
        assert!(valid_name("org.mpris.MediaPlayer2.com.spotify.Client"));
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
    async fn serve(
        session: &crate::test_bus::Bus,
        name: &'static str,
        label: &'static str,
        flag: Flag,
    ) -> zbus::Connection {
        session
            .builder()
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
    async fn automatic(bus: &Connection, selector: &Selector) -> Option<String> {
        selector.0.lock().await.scan = None;
        selector.select(bus, None).await.unwrap().map(|s| s.name)
    }
    fn pick(list: &[serde_json::Value], name: &str) -> bool {
        list.iter().any(|p| p["name"] == name)
    }

    #[test]
    fn the_player_that_started_last_wins_and_stays_through_pauses() {
        tauri::async_runtime::block_on(async {
            let selector = Selector::default();
            let first = Arc::new(StdMutex::new(false));
            let second = Arc::new(StdMutex::new(false));
            let session = crate::test_bus::Bus::new();
            let _a = serve(&session, FIRST, "First player", first.clone()).await;
            let second_server = serve(&session, SECOND, "Second player", second.clone()).await;
            let bus = session.builder().build().await.unwrap();
            assert_eq!(automatic(&bus, &selector).await, None);
            let list = list_players(&bus).await.unwrap();
            assert!(pick(&list, FIRST) && pick(&list, SECOND), "{list:?}");

            *first.lock().unwrap() = true;
            assert_eq!(automatic(&bus, &selector).await.as_deref(), Some(FIRST));
            *second.lock().unwrap() = true;
            assert_eq!(automatic(&bus, &selector).await.as_deref(), Some(SECOND));
            assert_eq!(
                selector
                    .select(&bus, Some(FIRST))
                    .await
                    .unwrap()
                    .unwrap()
                    .label,
                "First player"
            );
            *first.lock().unwrap() = false;
            assert_eq!(automatic(&bus, &selector).await.as_deref(), Some(SECOND));
            *first.lock().unwrap() = true;
            assert_eq!(
                automatic(&bus, &selector).await.as_deref(),
                Some(FIRST),
                "the resumed player wins"
            );
            *first.lock().unwrap() = false;
            assert_eq!(
                automatic(&bus, &selector).await.as_deref(),
                Some(SECOND),
                "the one still playing takes over"
            );
            *second.lock().unwrap() = false;
            assert_eq!(
                automatic(&bus, &selector).await.as_deref(),
                Some(SECOND),
                "keep the last paused player"
            );
            second_server.release_name(SECOND).await.unwrap();
            assert_eq!(automatic(&bus, &selector).await, None);
            *first.lock().unwrap() = true;
            assert!(selector.select(&bus, Some(SECOND)).await.unwrap().is_none());
            assert!(selector
                .select(&bus, Some("invalid"))
                .await
                .unwrap()
                .is_none());
            assert_eq!(automatic(&bus, &selector).await.as_deref(), Some(FIRST));
        });
    }
}
