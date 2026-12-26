//! A track list is optional. Reject incomplete or cyclic pagination rather than
//! replacing a known album with an apparently successful partial response.
use crate::{credentials, send, song_card};
use serde_json::Value;

// Genius has not confirmed the track list API or bulk offline storage.
// A null list tells the reader to keep existing entries without refreshing them.
const ALBUM_PREFETCH: bool = false;
const MISSING: &str = "Album track list unavailable.";
const LAST_PAGE: u64 = 20;
fn append(tracks: &mut Vec<Value>, reply: &Value, page: u64) -> Result<Option<u64>, &'static str> {
    let rows = reply["tracks"].as_array().ok_or(MISSING)?;
    if rows.len() > 50 || rows.is_empty() && page > 1 {
        return Err(MISSING);
    }
    for row in rows {
        let song = song_card(&row["song"]).ok_or(MISSING)?;
        tracks.push(song);
    }
    let Some(next) = reply.get("next_page").filter(|n| !n.is_null()) else {
        return Ok(None);
    };
    if rows.is_empty() || page >= LAST_PAGE || next.as_u64() != Some(page + 1) {
        return Err(MISSING);
    }
    Ok(Some(page + 1))
}

#[tauri::command]
pub async fn genius_album_tracks(
    client: tauri::State<'_, reqwest::Client>,
    album: u64,
) -> Result<Value, String> {
    if !ALBUM_PREFETCH {
        return Ok(Value::Null);
    }
    let token = credentials::token().await?;
    let mut tracks = Vec::new();
    let mut page = 1;
    loop {
        let reply = send(
            client
                .get(format!("https://api.genius.com/albums/{album}/tracks"))
                .bearer_auth(&token)
                .query(&[("page", page), ("per_page", 50)]),
        )
        .await?;
        match append(&mut tracks, &reply, page)? {
            Some(next) => {
                if credentials::token().await? != token {
                    return Err("Genius connection changed.".into());
                }
                page = next;
            }
            None => return Ok(Value::Array(tracks)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn row(id: u64) -> Value {
        json!({"song":{"id":id,"title":"Fixture", "primary_artist":{"name":"North Loop"},
           "url":"https://genius.com/songs/1", "private":"never cache"}})
    }
    #[test]
    fn tracks_follow_the_next_page_and_keep_only_song_cards() {
        let mut songs = vec![];
        assert_eq!(
            append(
                &mut songs,
                &json!({"tracks":[row(8),row(10)],"next_page":2}),
                1
            ),
            Ok(Some(2))
        );
        assert_eq!(
            append(&mut songs, &json!({"tracks":[row(12)],"next_page":null}), 2),
            Ok(None)
        );
        assert_eq!(songs.len(), 3);
        assert_eq!(songs[2]["id"], 12);
        assert!(songs[0].get("private").is_none());
    }
    #[test]
    fn bad_or_partial_album_pages_fail_closed() {
        for page in [
            json!({}),
            json!({"tracks":[{}]}),
            json!({"tracks":[],"next_page":2}),
            json!({"tracks":[row(4)],"next_page":1}),
            json!({"tracks":[row(4)],"next_page":4}),
            json!({"tracks":[row(4)],"next_page":"bad"}),
        ] {
            assert!(append(&mut Vec::new(), &page, 1).is_err());
        }
        assert!(append(
            &mut Vec::new(),
            &json!({"tracks":[row(4)],"next_page":21}),
            20
        )
        .is_err());
    }
}
