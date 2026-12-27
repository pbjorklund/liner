use reqwest::{Client, Url};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

const UNAVAILABLE: &str = "Genius sign-in is unavailable. Try again later.";
const CANCELLED: &str = "Sign-in cancelled.";
const EXPIRED: &str = "Sign-in expired. Start again in Liner.";
const LOCAL: &str = "Could not receive the browser reply. Try again.";
const TTL: Duration = Duration::from_secs(180);
static BUSY: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);

struct Attempt;
impl Drop for Attempt {
    fn drop(&mut self) {
        CANCEL.store(false, Ordering::Release);
        BUSY.store(false, Ordering::Release);
    }
}

fn active() -> Result<(), String> {
    if CANCEL.load(Ordering::Acquire) {
        return Err(CANCELLED.into());
    }
    Ok(())
}

#[tauri::command]
pub fn cancel_sign_in() {
    if BUSY.load(Ordering::Acquire) {
        CANCEL.store(true, Ordering::Release);
    }
}

fn origin() -> Option<&'static str> {
    configured_origin(option_env!("LINER_GENIUS_ORIGIN"))
}

fn configured_origin(value: Option<&str>) -> Option<&str> {
    let value = value.unwrap_or_else(|| include_str!("../../genius-origin.txt").trim());
    let url = Url::parse(value).ok()?;
    (url.scheme() == "https" && url.origin().ascii_serialization() == value).then_some(value)
}

#[tauri::command]
pub fn sign_in_ready() -> bool {
    origin().is_some()
}

async fn post(client: &Client, url: String, data: Value) -> Result<Value, String> {
    let mut response = client
        .post(url)
        .json(&data)
        .send()
        .await
        .map_err(|_| UNAVAILABLE)?;
    match response.status().as_u16() {
        200 => {}
        403 => return Err(CANCELLED.into()),
        410 => return Err(EXPIRED.into()),
        429 => return Err("Too many sign-in requests. Try again later.".into()),
        _ => return Err(UNAVAILABLE.into()),
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| UNAVAILABLE)? {
        if data.len() + chunk.len() > 16384 {
            return Err(UNAVAILABLE.into());
        }
        data.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&data).map_err(|_| UNAVAILABLE.into())
}

fn valid(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|c| c.is_ascii_hexdigit())
}

fn authorization(data: &Value, origin: &str) -> Result<Url, String> {
    let url =
        Url::parse(data["authorize"].as_str().ok_or(UNAVAILABLE)?).map_err(|_| UNAVAILABLE)?;
    let state = data["state"]
        .as_str()
        .filter(|v| valid(v))
        .ok_or(UNAVAILABLE)?;
    let params: Vec<_> = url.query_pairs().collect();
    let expected = format!("{origin}/callback");
    let has = |key: &str, value: &str| params.iter().any(|(k, v)| k == key && v == value);
    if url.origin().ascii_serialization() != "https://api.genius.com"
        || url.path() != "/oauth/authorize"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || params.len() != 5
        || !has("state", state)
        || !has("redirect_uri", &expected)
        || !has("response_type", "code")
        || !has("scope", "")
        || !params
            .iter()
            .any(|(k, v)| k == "client_id" && !v.is_empty())
    {
        return Err(UNAVAILABLE.into());
    }
    Ok(url)
}

fn receipt(request: &str, port: u16, state: &str) -> Option<String> {
    let mut lines = request.lines();
    let value = lines
        .next()?
        .strip_prefix(&format!("GET /liner/{state}/"))?
        .strip_suffix(" HTTP/1.1")?;
    let host = format!("Host: 127.0.0.1:{port}");
    (valid(value) && lines.any(|line| line.eq_ignore_ascii_case(&host))).then(|| value.to_owned())
}

fn read_reply(mut stream: TcpStream, port: u16, state: &str) -> Option<String> {
    stream.set_read_timeout(Some(Duration::from_secs(1))).ok()?;
    stream
        .set_write_timeout(Some(Duration::from_secs(1)))
        .ok()?;
    let until = Instant::now() + Duration::from_secs(2);
    let mut buffer = [0u8; 8192];
    let mut used = 0;
    while !buffer[..used].ends_with(b"\r\n\r\n") {
        if Instant::now() >= until || CANCEL.load(Ordering::Acquire) {
            return None;
        }
        let count = stream.read(&mut buffer[used..]).ok()?;
        if count == 0 {
            return None;
        }
        used += count;
    }
    let request = std::str::from_utf8(&buffer[..used]).ok()?;
    let result = receipt(request, port, state);
    let (status, message) = if result.is_some() {
        (
            "200 OK",
            "Return to Liner to finish signing in. You can close this tab.",
        )
    } else {
        ("404 Not Found", "Not found.")
    };
    let _ = write!(stream,"HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{message}",message.len());
    result
}

fn wait(listener: TcpListener, port: u16, state: String) -> Result<String, String> {
    let deadline = Instant::now() + TTL;
    listener.set_nonblocking(true).map_err(|_| LOCAL)?;
    while Instant::now() < deadline {
        active()?;
        match listener.accept() {
            Ok((socket, _)) => {
                socket.set_nonblocking(false).map_err(|_| LOCAL)?;
                if let Some(ticket) = read_reply(socket, port, &state) {
                    return Ok(ticket);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100))
            }
            Err(_) => return Err(LOCAL.into()),
        }
    }
    Err(EXPIRED.into())
}

#[tauri::command]
pub async fn sign_in(client: tauri::State<'_, Client>) -> Result<bool, String> {
    let base = origin().ok_or("Browser sign-in is not configured in this build.")?;
    if BUSY.swap(true, Ordering::AcqRel) {
        return Err("A sign-in is already in progress.".into());
    }
    let _attempt = Attempt;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|_| LOCAL)?;
    let port = listener.local_addr().map_err(|_| LOCAL)?.port();
    let data = post(&client, format!("{base}/v1/start"), json!({"port":port})).await?;
    let url = authorization(&data, base)?;
    let proof = data["proof"]
        .as_str()
        .filter(|v| valid(v))
        .ok_or(UNAVAILABLE)?;
    let state = data["state"].as_str().ok_or(UNAVAILABLE)?.to_owned();
    active()?;
    super::launch_browser(url)?;
    let ticket = tauri::async_runtime::spawn_blocking(move || wait(listener, port, state))
        .await
        .map_err(|_| LOCAL)??;
    active()?;
    let result = post(
        &client,
        format!("{base}/v1/finish"),
        json!({"state":data["state"],"proof":proof,"receipt":ticket}),
    )
    .await?;
    active()?;
    let value = result["access_token"]
        .as_str()
        .filter(|v| !v.is_empty())
        .ok_or(UNAVAILABLE)?;
    super::validate_token(&client, value).await?;
    active()?;
    super::credentials::store(value.to_owned()).await?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normal_builds_offer_browser_sign_in_without_build_secrets() {
        let default = configured_origin(None).expect("missing sign-in service");
        assert_eq!(default, "https://liner-genius.pbjorklund.workers.dev");
        if option_env!("LINER_GENIUS_ORIGIN").is_none() {
            assert!(sign_in_ready());
            assert_eq!(origin(), Some(default));
        }
        let custom = "https://login.example.test";
        assert_eq!(configured_origin(Some(custom)), Some(custom));
        for invalid in [
            "",
            "http://login.example.test",
            "https://login.example.test/callback",
        ] {
            assert_eq!(configured_origin(Some(invalid)), None);
        }
    }

    #[test]
    fn loopback_returns_only_a_receipt_and_closes_after_one_valid_reply() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let state = "a".repeat(64);
        let receipt = "b".repeat(64);
        let session = state.clone();
        let waiter = std::thread::spawn(move || wait(listener, address.port(), session));
        for (nonce, status) in [("wrong", "404 Not Found"), (receipt.as_str(), "200 OK")] {
            let mut socket = TcpStream::connect_timeout(&address, Duration::from_secs(2)).unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            write!(
                socket,
                "GET /liner/{state}/{nonce} HTTP/1.1\r\nHost: {address}\r\n\r\n"
            )
            .unwrap();
            let mut response = String::new();
            socket.read_to_string(&mut response).unwrap();
            assert!(response.starts_with(&format!("HTTP/1.1 {status}")));
            assert!(!response.contains(&state) && !response.contains(nonce));
        }
        assert_eq!(waiter.join().unwrap().unwrap(), receipt);
    }

    #[test]
    fn accept_only_a_matching_browser_reply_on_this_port() {
        let state = "a".repeat(64);
        let nonce = "b".repeat(64);
        let req = format!("GET /liner/{state}/{nonce} HTTP/1.1\r\nHost: 127.0.0.1:42341\r\n\r\n");
        assert_eq!(receipt(&req, 42341, &state), Some(nonce.clone()));
        assert_eq!(receipt(&req, 42342, &state), None);
        assert_eq!(receipt(&req, 42341, &nonce), None);
        assert_eq!(receipt(&req.replace("GET ", "POST "), 42341, &state), None);
        assert_eq!(receipt(&req.replace(&nonce, "short"), 42341, &state), None);
    }

    #[test]
    fn sign_in_never_launches_another_site_or_asks_for_write_access() {
        let base = "https://login.example.test";
        let state = "a".repeat(64);
        let url = format!("https://api.genius.com/oauth/authorize?client_id=fixture&response_type=code&redirect_uri={base}/callback&state={state}&scope=");
        let check = |url: &str| authorization(&json!({"state":state,"authorize":url}), base);
        assert!(check(&url).is_ok());
        for bad in [
            url.replace("api.genius.com", "api.genius.com.example.test"),
            url.replace("scope=", "scope=vote"),
            url.replace("response_type=code", "response_type=token"),
            url.replace("/callback", "/other"),
            format!("{url}&state=second"),
        ] {
            assert!(check(&bad).is_err());
        }
    }
}
