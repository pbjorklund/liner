//! Build links from a fixed service and one album ID or search term. Never
//! send an external URL supplied by catalog metadata to the desktop shell.
use reqwest::Url;
use serde_json::Value;

fn album(service: &str, id: &str) -> Option<Url> {
    if !id.bytes().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    let base = match service {
        "TIDAL"
            if (1..=19).contains(&id.len())
                && !id.starts_with('0')
                && id.bytes().all(|c| c.is_ascii_digit()) =>
        {
            "https://tidal.com/album/"
        }
        "Spotify" if id.len() == 22 => "https://open.spotify.com/album/",
        "Qobuz" if (12..=14).contains(&id.len()) => "https://open.qobuz.com/album/",
        _ => return None,
    };
    Url::parse(&format!("{base}{id}")).ok()
}

fn search(service: &str, text: &str) -> Option<Url> {
    if text.chars().count() > 500
        || text.chars().any(char::is_control)
        || !text.chars().any(char::is_alphanumeric)
    {
        return None;
    }
    let base = match service {
        "TIDAL" => "https://tidal.com/search",
        "Spotify" => "https://open.spotify.com/search",
        "Qobuz" => "https://www.qobuz.com/us-en/search",
        _ => return None,
    };
    let mut url = Url::parse(base).ok()?;
    if service == "Spotify" {
        url.path_segments_mut().ok()?.push(text);
    } else {
        url.query_pairs_mut().append_pair("q", text);
    }
    Some(url)
}

fn destination_url(data: &Value) -> Option<Url> {
    if data.as_object()?.len() != 2 {
        return None;
    }
    let service = data["service"].as_str()?;
    match (data["albumId"].as_str(), data["search"].as_str()) {
        (Some(id), None) => album(service, id),
        (None, Some(text)) => search(service, text),
        _ => None,
    }
}

#[tauri::command]
pub async fn open_album(destination: Value) -> Result<(), String> {
    super::launch_browser(destination_url(&destination).ok_or("Invalid album destination.")?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn album_links_are_canonical_and_search_strings_cannot_change_host_or_path() {
        for (service, id, host) in [
            ("TIDAL", "1201", "tidal.com"),
            ("Spotify", "0123456789abcdefghijKL", "open.spotify.com"),
            ("Qobuz", "123456789abcd", "open.qobuz.com"),
        ] {
            let dest = destination_url(&json!({"service":service,"albumId":id})).unwrap();
            assert_eq!(dest.as_str(), format!("https://{host}/album/{id}"));
            let q = "West / East ?drive&x=3#split";
            let dest = destination_url(&json!({"service":service,"search":q})).unwrap();
            assert!(dest.fragment().is_none());
            if service == "Spotify" {
                assert_eq!(dest.path_segments().unwrap().count(), 2);
                assert!(dest.query().is_none());
            } else {
                assert_eq!(
                    dest.query_pairs().collect::<Vec<_>>(),
                    vec![("q".into(), q.into())]
                );
            }
        }
        for value in [
            json!({"service":"TIDAL","albumId":"0"}),
            json!({"service":"Spotify","albumId":"12"}),
            json!({"service":"TIDAL","albumId":"1","search":"Example"}),
            json!({"service":"Qobuz","albumId":"/abcde1234567"}),
            json!({"service":"TIDAL","url":"https://example.test/"}),
            json!({"service":"Other","search":"Name"}),
            json!({"service":"Spotify","search":".."}),
            json!({"service":"TIDAL","search":"One\nTwo"}),
        ] {
            assert!(destination_url(&value).is_none());
        }
    }
}
