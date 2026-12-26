//! Run only on an empty Windows test desktop. No audio, account, network or
//! file is needed: the fixture publishes its own silent media controls.
use super::*;
use crate::session_policy::TICKS;
use windows::{
    core::Owned,
    Foundation::{TimeSpan, TypedEventHandler},
    Media::{
        MediaPlaybackStatus, MediaPlaybackType, Playback::MediaPlayer,
        PlaybackPositionChangeRequestedEventArgs, SystemMediaTransportControls as Controls,
        SystemMediaTransportControlsTimelineProperties as Times,
    },
    Win32::System::Com::CoIncrementMTAUsage,
};

fn publish(
    controls: &Controls,
    title: &str,
    status: MediaPlaybackStatus,
    ms: i64,
) -> windows::core::Result<()> {
    let updater = controls.DisplayUpdater()?;
    updater.SetType(MediaPlaybackType::Music)?;
    let music = updater.MusicProperties()?;
    music.SetTitle(&title.into())?;
    music.SetArtist(&"North Loop".into())?;
    music.SetAlbumTitle(&"Night Service".into())?;
    updater.Update()?;
    controls.SetPlaybackStatus(status)?;
    let times = Times::new()?;
    let end = TimeSpan {
        Duration: 91000 * TICKS,
    };
    times.SetStartTime(TimeSpan::default())?;
    times.SetEndTime(end)?;
    times.SetMinSeekTime(TimeSpan::default())?;
    times.SetMaxSeekTime(end)?;
    times.SetPosition(TimeSpan {
        Duration: ms * TICKS,
    })?;
    controls.UpdateTimelineProperties(&times)
}

async fn sample(desktop: &mut Desktop, expected: &str, playing: bool) -> Value {
    let start = std::time::Instant::now();
    loop {
        desktop.refresh().await.unwrap();
        assert!(
            desktop.sessions.all.len() <= 1,
            "The test desktop must have only the fixture."
        );
        if let Some(session) = desktop.sessions.select(None) {
            if let Ok(row) = Recording::read(session).await {
                if row.title == expected && session.source.playing == playing {
                    return row.snapshot(session);
                }
            }
        }
        assert!(
            start.elapsed() < Duration::from_secs(5),
            "No matching session update."
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

#[test]
#[ignore = "needs an empty disposable Windows 10/11 desktop with media services"]
fn windows_media_fixture() -> windows::core::Result<()> {
    assert_eq!(
        std::env::var("LINER_DISPOSABLE_WINDOWS").as_deref(),
        Ok("1")
    );
    // The test owns this one MTA reference until all media objects are dropped.
    let _mta = unsafe { Owned::new(CoIncrementMTAUsage()?) };
    let mut desktop = Desktop::default();
    tauri::async_runtime::block_on(async {
        desktop.refresh().await.unwrap();
        assert!(
            desktop.sessions.all.is_empty(),
            "Use a clean Windows desktop."
        );
        let player = MediaPlayer::new()?;
        player.CommandManager()?.SetIsEnabled(false)?;
        let controls = player.SystemMediaTransportControls()?;
        let (send, receive) = std::sync::mpsc::channel();
        let handler = TypedEventHandler::<Controls, PlaybackPositionChangeRequestedEventArgs>::new(
            move |_, request| {
                let _ = send.send(request.ok()?.RequestedPlaybackPosition()?.Duration);
                Ok(())
            },
        );
        let token = controls.PlaybackPositionChangeRequested(&handler)?;
        controls.SetIsPlayEnabled(true)?;
        controls.SetIsPauseEnabled(true)?;
        controls.SetIsEnabled(true)?;
        publish(
            &controls,
            "Half Past Two",
            MediaPlaybackStatus::Playing,
            1000,
        )?;
        let song = sample(&mut desktop, "Half Past Two", true).await;
        assert!(song["positionKnown"] == true && song["duration"] == 91000);
        let app = song["player"].as_str().unwrap();
        let key = song["seekKey"].as_str().unwrap();
        publish(
            &controls,
            "Half Past Two",
            MediaPlaybackStatus::Paused,
            5000,
        )?;
        let paused = sample(&mut desktop, "Half Past Two", false).await;
        assert!(paused["position"] == 5000);
        set_position(&mut desktop, app, key, 33000).await.unwrap();
        assert_eq!(receive.recv_timeout(LIMIT).unwrap(), 33000 * TICKS);
        publish(&controls, "Westbound", MediaPlaybackStatus::Playing, 0)?;
        sample(&mut desktop, "Westbound", true).await;
        assert!(matches!(
            set_position(&mut desktop, app, key, 500).await,
            Err(CHANGED)
        ));
        controls.RemovePlaybackPositionChangeRequested(token)?;
        controls.SetIsEnabled(false)?;
        player.Close()
    })
}
