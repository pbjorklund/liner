use std::collections::HashMap;
use zbus::{
    zvariant::{OwnedObjectPath, OwnedValue},
    Connection,
};

#[tauri::command]
pub async fn seek(
    bus: tauri::State<'_, Connection>,
    player: Option<String>,
    track_id: String,
    position_ms: i64,
) -> Result<(), String> {
    let name = crate::players::player_name(player.as_deref());
    match crate::players::player_proxy(&bus, &name).await {
        Ok(player) => set_position(&player, &track_id, position_ms)
            .await
            .map_err(str::to_owned),
        Err(_) => {
            let label = crate::players::identity(&bus, &name).await;
            Err(format!(
                "Cannot reach {label}. Check that the player is running."
            ))
        }
    }
}

async fn set_position(
    player: &zbus::Proxy<'_>,
    track_id: &str,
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
    // SONE 0.24 does not check the supplied track path. Recheck the displayed
    // TIDAL URL immediately before sending the absolute MPRIS position.
    let mut meta: HashMap<String, OwnedValue> = player
        .get_property("Metadata")
        .await
        .map_err(|_| unavailable)?;
    let url = meta
        .remove("xesam:url")
        .and_then(|v| String::try_from(v).ok());
    if track_id.is_empty() || url.as_deref() != Some(track_id) {
        return Err("The track changed. Select a line on the current track.");
    }
    let path = meta
        .remove("mpris:trackid")
        .and_then(|v| OwnedObjectPath::try_from(v).ok())
        .ok_or("The player did not provide a track identifier.")?;
    let length = meta
        .remove("mpris:length")
        .and_then(|v| i64::try_from(v).ok())
        .unwrap_or_default();
    let micros = position_ms
        .max(0)
        .checked_mul(1000)
        .ok_or("Invalid timestamp.")?;
    if length > 0 && micros >= length {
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
    use std::sync::{Arc, Mutex};
    use zbus::zvariant::{ObjectPath, Value};
    struct Player(Arc<Mutex<Vec<(String, i64)>>>);
    #[zbus::interface(name = "org.mpris.MediaPlayer2.Player")]
    impl Player {
        #[zbus(property)]
        fn can_seek(&self) -> bool {
            true
        }
        #[zbus(property)]
        fn metadata(&self) -> HashMap<&str, Value<'_>> {
            HashMap::from([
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
            let server = zbus::connection::Builder::session()
                .unwrap()
                .serve_at(path, Player(calls.clone()))
                .unwrap()
                .build()
                .await
                .unwrap();
            let bus = Connection::session().await.unwrap();
            let player = zbus::Proxy::new(
                &bus,
                server.unique_name().unwrap(),
                path,
                "org.mpris.MediaPlayer2.Player",
            )
            .await
            .unwrap();
            let track = "tidal://track/42";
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
