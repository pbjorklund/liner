use crate::{mpris::Recording, players};
use zbus::Connection;

#[tauri::command]
pub async fn seek(
    bus: tauri::State<'_, Connection>,
    player: String,
    seek_key: String,
    position_ms: i64,
) -> Result<(), String> {
    seek_in(&bus, &player, &seek_key, position_ms)
        .await
        .map_err(str::to_owned)
}

pub async fn seek_in(
    bus: &Connection,
    name: &str,
    seek_key: &str,
    position_ms: i64,
) -> Result<(), &'static str> {
    let unavailable = "Cannot reach the player. Check that it is still running.";
    let owner = players::owner(bus, name).await.map_err(|_| unavailable)?;
    let player = players::player_proxy(bus, &owner)
        .await
        .map_err(|_| unavailable)?;
    set_position(&player, seek_key, position_ms).await
}

async fn set_position(
    player: &zbus::Proxy<'_>,
    seek_key: &str,
    position_ms: i64,
) -> Result<(), &'static str> {
    let unavailable = "Cannot reach the player. Check that it is still running.";
    if !player
        .get_property::<bool>("CanSeek")
        .await
        .map_err(|_| unavailable)?
    {
        return Err("The player cannot seek in this track.");
    }
    let changed = "The track changed. Select a line on the current track.";
    let current = Recording::read(player)
        .await
        .map_err(|_| unavailable)?
        .ok_or(changed)?;
    if seek_key != current.seek_key {
        return Err(changed);
    }
    let path = current
        .path
        .ok_or("The player did not provide a track identifier.")?;
    let micros = position_ms
        .max(0)
        .checked_mul(1000)
        .ok_or("Invalid timestamp.")?;
    if current.length > 0 && micros >= current.length {
        return Err("This line starts beyond the end of the track.");
    }
    player
        .call::<_, _, ()>("SetPosition", &(path, micros))
        .await
        .map_err(|_| "The player could not seek to this line.")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        collections::HashMap,
        sync::{Arc, Mutex},
    };
    use zbus::zvariant::{ObjectPath, Value};
    struct Player(Arc<Mutex<Vec<(String, i64)>>>);
    #[zbus::interface(name = "org.mpris.MediaPlayer2.Player")]
    impl Player {
        #[zbus(property)]
        fn can_seek(&self) -> bool {
            true
        }
        #[zbus(property)]
        fn playback_status(&self) -> &str {
            "Playing"
        }
        #[zbus(property)]
        fn metadata(&self) -> HashMap<&str, Value<'_>> {
            HashMap::from([
                ("xesam:title", Value::from("Half Past Two")),
                ("xesam:url", Value::from("tidal://track/42")),
                (
                    "mpris:trackid",
                    Value::from(ObjectPath::try_from("/Track/42").unwrap()),
                ),
                ("mpris:length", Value::from(120_000_000i64)),
            ])
        }
        fn set_position(&self, id: ObjectPath<'_>, position: i64) {
            self.0.lock().unwrap().push((id.to_string(), position));
        }
    }
    #[test]
    fn mpris_absolute_seek() {
        tauri::async_runtime::block_on(async {
            let calls = Arc::new(Mutex::new(Vec::new()));
            let path = "/org/mpris/MediaPlayer2";
            let session = crate::test_bus::Bus::new();
            let server = session
                .builder()
                .serve_at(path, Player(calls.clone()))
                .unwrap()
                .build()
                .await
                .unwrap();
            let bus = session.builder().build().await.unwrap();
            let player = zbus::Proxy::new(
                &bus,
                server.unique_name().unwrap(),
                path,
                "org.mpris.MediaPlayer2.Player",
            )
            .await
            .unwrap();
            let current = Recording::read(&player).await.unwrap().unwrap();
            let track = &current.seek_key;
            assert!(set_position(&player, "tidal://track/1", 200).await.is_err());
            assert!(set_position(&player, track, 120000).await.is_err());
            set_position(&player, track, 90234).await.unwrap();
            set_position(&player, track, -100).await.unwrap();
            assert_eq!(
                *calls.lock().unwrap(),
                vec![("/Track/42".into(), 90_234_000), ("/Track/42".into(), 0)]
            );
        })
    }
}
