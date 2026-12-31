//! A stream's address with what its server wants: `http://host/a.mpd|User-Agent=X&Referer=Y&license_key=…`.
//!
//! The playlist parsers write this form (see `stream-address.ts`). Everything that opens a stream takes it apart here:
//! the players get the details as options of that one file, so nothing is left over for the next channel.

const LICENSE_TYPE: &str = "license_type";
const LICENSE_KEY: &str = "license_key";
const MANIFEST_TYPE: &str = "manifest_type";
const CATCHUP_CORRECTION: &str = "catchup_correction";
/// What `inspect_stream` found out: the server calls its HLS list something else.
const DETECTED_TYPE: &str = "detected_type";

#[derive(Debug, Default, Clone, PartialEq)]
pub struct StreamAddress {
    pub url: String,
    pub headers: Vec<(String, String)>,
    /// Published ClearKey keys, `(key id, key)` in hex.
    pub keys: Vec<(String, String)>,
    pub is_hls: bool,
    /// Where the ClearKey keys are asked for, when the playlist gives a server instead of the keys.
    pub key_server: Option<String>,
}

/// The one spelling of a name, and whether it is an HTTP header.
fn known_name(name: &str) -> Option<(&'static str, bool)> {
    Some(match name.to_ascii_lowercase().as_str() {
        "user-agent" | "useragent" => ("User-Agent", true),
        "referer" | "referrer" => ("Referer", true),
        "origin" => ("Origin", true),
        "cookie" => ("Cookie", true),
        "authorization" => ("Authorization", true),
        "license_type" | "drmscheme" | "drm_scheme" => (LICENSE_TYPE, false),
        "license_key" | "drmlicense" | "drm_license" | "drm_license_uri" => (LICENSE_KEY, false),
        "manifest_type" => (MANIFEST_TYPE, false),
        "catchup_correction" => (CATCHUP_CORRECTION, false),
        "detected_type" => (DETECTED_TYPE, false),
        _ => return None,
    })
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%')
            .then(|| text.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(bytes[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    // Same as the TypeScript side: text that is not encoded properly stays as it is.
    String::from_utf8(out).unwrap_or_else(|_| text.to_string())
}

fn percent_encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{:02X}", b),
        })
        .collect()
}

/// `A=1&B=2` as names and values. A licence address keeps its own parameters: they are not headers.
fn parse_tail(tail: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let mut in_licence = false;
    for part in tail.split(['&', '|']) {
        let (name, raw) = part.split_once('=').map_or(("", ""), |(n, v)| (n.trim(), v.trim()));
        let known = known_name(name);
        if in_licence && known.is_none() {
            if let Some((_, licence)) = out.iter_mut().find(|(n, _)| n == LICENSE_KEY) {
                licence.push('&');
                licence.push_str(part);
            }
            continue;
        }
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            continue;
        }
        let name = known.map_or(name, |(n, _)| n).to_string();
        in_licence = name == LICENSE_KEY && raw.to_ascii_lowercase().starts_with("http");
        set(&mut out, name, percent_decode(raw));
    }
    out
}

fn set(props: &mut Vec<(String, String)>, name: String, value: String) {
    match props.iter_mut().find(|(n, _)| *n == name) {
        Some((_, old)) => *old = value,
        None => props.push((name, value)),
    }
}

fn split(address: &str) -> (&str, Vec<(String, String)>) {
    match address.split_once('|') {
        Some((url, tail)) if url.contains("://") && (tail.is_empty() || tail.contains('=')) => (url, parse_tail(tail)),
        _ => (address, Vec::new()),
    }
}

/// `address` with more details; the new ones win over those it already has.
pub fn with_props(address: &str, more: Vec<(String, String)>) -> String {
    if more.iter().all(|(_, v)| v.trim().is_empty()) {
        return address.to_string();
    }
    let (url, mut props) = split(address);
    for (name, value) in more.into_iter().filter(|(_, v)| !v.trim().is_empty()) {
        set(&mut props, name, value.trim().to_string());
    }
    let tail: Vec<String> = props.iter().map(|(n, v)| format!("{}={}", n, percent_encode(v))).collect();
    format!("{}|{}", url, tail.join("&"))
}

/// The name/value pairs of `{"name":"value",…}`; anything else in the text is skipped.
fn json_pairs(text: &str) -> Vec<(String, String)> {
    match serde_json::from_str::<serde_json::Value>(text) {
        Ok(serde_json::Value::Object(map)) => map
            .into_iter()
            .filter_map(|(k, v)| v.as_str().map(|v| (k, v.to_string())))
            .collect(),
        _ => Vec::new(),
    }
}

/// The details in one playlist line (`#EXTVLCOPT`, `#KODIPROP`, `#EXTHTTP`); empty when the line is something else.
pub fn props_from_line(line: &str) -> Vec<(String, String)> {
    let Some((tag, text)) = line.split_once(':') else {
        return Vec::new();
    };
    let text = text.trim();
    let tag = tag.to_ascii_uppercase();
    if tag == "#EXTHTTP" {
        return json_pairs(text)
            .into_iter()
            .map(|(n, v)| (known_name(&n).map_or(n.clone(), |(k, _)| k.to_string()), v))
            .collect();
    }
    let Some((key, value)) = text.split_once('=') else {
        return Vec::new();
    };
    let key = key.trim().to_ascii_lowercase();
    let value = value.trim().to_string();
    if tag == "#EXTVLCOPT" {
        return match key.strip_prefix("http-").and_then(known_name) {
            Some((name, true)) => vec![(name.to_string(), value)],
            _ => Vec::new(),
        };
    }
    if tag != "#KODIPROP" {
        return Vec::new();
    }
    match key.strip_prefix("inputstream.adaptive.").unwrap_or(&key) {
        LICENSE_TYPE => vec![(LICENSE_TYPE.into(), value)],
        LICENSE_KEY => vec![(LICENSE_KEY.into(), value)],
        MANIFEST_TYPE => vec![(MANIFEST_TYPE.into(), value)],
        "stream_headers" | "manifest_headers" | "common_headers" => parse_tail(&value),
        "drm_legacy" => {
            let mut parts = value.split('|').map(|p| p.trim().to_string());
            vec![(LICENSE_TYPE.into(), parts.next().unwrap_or_default()), (LICENSE_KEY.into(), parts.next().unwrap_or_default())]
        }
        "drm" => {
            let Ok(serde_json::Value::Object(systems)) = serde_json::from_str(&value) else {
                return Vec::new();
            };
            let Some((system, details)) = systems.into_iter().next() else {
                return Vec::new();
            };
            let licence = &details["license"];
            let key = licence["server_url"].as_str().map(str::to_string).unwrap_or_else(|| {
                if licence["keyids"].is_object() { licence["keyids"].to_string() } else { String::new() }
            });
            vec![(LICENSE_TYPE.into(), system), (LICENSE_KEY.into(), key)]
        }
        _ => Vec::new(),
    }
}

/// A key or key id as 32 hex digits, from hex (with or without dashes) or base64.
fn hex_key(text: &str) -> Option<String> {
    use base64::Engine;
    let text = text.trim();
    let hex = text.replace('-', "").to_ascii_lowercase();
    if hex.len() == 32 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Some(hex);
    }
    let text = text.trim_end_matches('=').replace('+', "-").replace('/', "_");
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(text).ok()?;
    (bytes.len() == 16).then(|| bytes.iter().map(|b| format!("{:02x}", b)).collect())
}

/// "kid:key" pairs, `{"kid":"key"}`, or a key server's answer `{"keys":[{"kid":…,"k":…}]}`; other forms are left out.
fn clear_keys(text: &str) -> Vec<(String, String)> {
    let answer: serde_json::Value = serde_json::from_str(text).unwrap_or_default();
    let pairs = if let Some(keys) = answer["keys"].as_array() {
        keys.iter()
            .filter_map(|k| Some((k["kid"].as_str()?.to_string(), k["k"].as_str()?.to_string())))
            .collect()
    } else if answer.is_object() {
        json_pairs(text)
    } else {
        text.split([',', ';', ' '])
            .filter_map(|p| p.split_once(':'))
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect()
    };
    pairs.into_iter().filter_map(|(id, key)| Some((hex_key(&id)?, hex_key(&key)?))).collect()
}

pub fn parse(address: &str) -> StreamAddress {
    let (url, props) = split(address);
    let keys = props
        .iter()
        .find(|(n, _)| n == LICENSE_KEY)
        .map(|(_, v)| clear_keys(v))
        .unwrap_or_default();
    let prop = |name: &str| props.iter().find(|(n, _)| n == name).map(|(_, v)| v.trim());
    let key_server = prop(LICENSE_KEY)
        .filter(|key| key.starts_with("http") && prop(LICENSE_TYPE).is_some_and(|t| t.to_ascii_lowercase().contains("clearkey")))
        .map(str::to_string);
    let is_hls = props.iter().any(|(n, v)| n == DETECTED_TYPE && v == "hls");
    let headers = props
        .into_iter()
        // A line break in a value would smuggle in a header of its own.
        .filter(|(n, v)| {
            ![LICENSE_TYPE, LICENSE_KEY, MANIFEST_TYPE, CATCHUP_CORRECTION, DETECTED_TYPE].contains(&n.as_str()) && !v.contains(['\r', '\n'])
        })
        .collect();
    StreamAddress { url: url.to_string(), headers, keys, is_hls, key_server }
}

impl StreamAddress {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }

    /// mpv's options for this one file, as the last argument of `loadfile`. Empty when there are none.
    pub fn mpv_options(&self) -> String {
        // %length%text: mpv takes the text as it is, whatever it contains.
        let quote = |text: &str| format!("%{}%{}", text.len(), text);
        let mut options = Vec::new();
        let mut other = Vec::new();
        for (name, value) in &self.headers {
            match name.as_str() {
                "User-Agent" => options.push(format!("user-agent={}", quote(value))),
                "Referer" => options.push(format!("referrer={}", quote(value))),
                _ => other.push(format!("{}: {}", name, value).replace(',', "\\,")),
            }
        }
        if !other.is_empty() {
            options.push(format!("http-header-fields={}", quote(&other.join(","))));
        }
        if !self.keys.is_empty() {
            let keys: Vec<String> = self.keys.iter().map(|(id, key)| format!("{}={}", id, key)).collect();
            let list = format!("cenc_decryption_keys={}", quote(&keys.join(":")));
            options.push(format!("demuxer-lavf-o={}", quote(&list)));
        }
        if self.is_hls {
            options.push("demuxer-lavf-format=hls".to_string());
        }
        options.join(",")
    }

    /// `loadfile` with its arguments, for either player.
    pub fn loadfile_args(&self) -> Vec<String> {
        let mut args = vec![self.url.clone()];
        let options = self.mpv_options();
        if !options.is_empty() {
            args.extend(["replace".to_string(), "-1".to_string(), options]);
        }
        args
    }

    pub fn header_map(&self) -> reqwest::header::HeaderMap {
        self.headers
            .iter()
            .filter_map(|(n, v)| {
                Some((
                    reqwest::header::HeaderName::from_bytes(n.as_bytes()).ok()?,
                    reqwest::header::HeaderValue::from_str(v).ok()?,
                ))
            })
            .collect()
    }
}

/// The ids of the keys a DASH list names (`cenc:default_KID="…"`), in hex.
fn key_ids(manifest: &str) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for part in manifest.split("default_KID=").skip(1) {
        let id = part.get(1..).and_then(|p| p.split(['"', '\'']).next()).and_then(hex_key);
        ids.extend(id.filter(|id| !ids.contains(id)));
    }
    ids
}

/// Why there is no key, for the viewer. The long number is Widevine's name in every DASH list.
fn no_key(manifest: &str) -> &'static str {
    if manifest.to_ascii_lowercase().contains("edef8ba9-79d6-4ace-a3c8-27dcd51d21ed") {
        "Locked with Widevine"
    } else {
        "The key server gave no key"
    }
}

/// The address with its ClearKey keys in place of the key server that gives them. The standard request (W3C EME, as in
/// the Android app): the ids of the keys the stream needs. Addresses without a key server stay as they are.
/// shortcut: a stream that changes its keys while it runs has to be opened again, ask again when that turns up.
pub async fn with_keys(url: String, user_agent: Option<&str>) -> Result<String, String> {
    use base64::Engine;
    use reqwest::cookie::CookieStore;
    let address = parse(&url);
    let Some(server) = address.key_server.clone() else {
        return Ok(url);
    };
    let jar = std::sync::Arc::new(reqwest::cookie::Jar::default());
    let client = reqwest::Client::builder()
        .user_agent(user_agent.unwrap_or(crate::DEFAULT_USER_AGENT))
        .default_headers(address.header_map())
        .cookie_provider(jar.clone())
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let (manifest, url) = match client.get(&address.url).send().await {
        Ok(answer) => {
            let cookies = jar.cookies(answer.url());
            let manifest = answer.text().await.unwrap_or_default();
            // The cookie it set is needed for all that follows (see `inspect_stream`).
            let found = with_findings(&url, &manifest, cookies.as_ref().and_then(|c| c.to_str().ok()));
            (manifest, found)
        }
        Err(_) => (String::new(), url),
    };
    let kids: Vec<String> = key_ids(&manifest)
        .iter()
        .map(|id| {
            let bytes: Vec<u8> = (0..32).step_by(2).filter_map(|i| u8::from_str_radix(&id[i..i + 2], 16).ok()).collect();
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
        })
        .collect();
    // Playlists also name a key server for streams that are not locked. A list that cannot be read: the player says why.
    if kids.is_empty() {
        return Ok(url);
    }
    let ask = client.post(&server).json(&serde_json::json!({ "kids": kids, "type": "temporary" }));
    // Some servers only answer a plain request.
    for request in [ask, client.get(&server)] {
        let Ok(answer) = request.send().await else { continue };
        let keys = clear_keys(&answer.text().await.unwrap_or_default());
        if !keys.is_empty() {
            let keys: Vec<String> = keys.iter().map(|(id, key)| format!("{}:{}", id, key)).collect();
            return Ok(with_props(&url, vec![(LICENSE_KEY.to_string(), keys.join(","))]));
        }
    }
    Err(no_key(&manifest).to_string())
}

/// `address` with what its server says about it: `text` is the beginning of its answer, `cookies` what it set.
fn with_findings(address: &str, text: &str, cookies: Option<&str>) -> String {
    let mut found = Vec::new();
    if text.trim_start_matches('\u{feff}').trim_start().starts_with("#EXTM3U") && text.contains("#EXT-X-") {
        found.push((DETECTED_TYPE.to_string(), "hls".to_string()));
    }
    if let Some(cookies) = cookies {
        let own = parse(address).header("Cookie").map(|c| format!("{}; ", c)).unwrap_or_default();
        found.push(("Cookie".to_string(), format!("{}{}", own, cookies)));
    }
    with_props(address, found)
}

/// Looks at a stream the player could not open. The player does not send back a cookie the server has just set, and
/// takes an HLS list for a list of files when the server calls it something else. The same address: nothing found.
#[tauri::command]
pub async fn inspect_stream(url: String, user_agent: Option<String>) -> Result<String, String> {
    use reqwest::cookie::CookieStore;
    let address = parse(&url);
    if !address.url.starts_with("http") {
        return Ok(url);
    }
    let jar = std::sync::Arc::new(reqwest::cookie::Jar::default());
    let client = reqwest::Client::builder()
        .user_agent(user_agent.unwrap_or_else(|| crate::DEFAULT_USER_AGENT.to_string()))
        .default_headers(address.header_map())
        .cookie_provider(jar.clone())
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;
    let mut answer = client.get(&address.url).send().await.map_err(|e| e.without_url().to_string())?;
    let mut start = Vec::new();
    while start.len() < 4096 {
        match answer.chunk().await {
            Ok(Some(chunk)) => start.extend_from_slice(&chunk),
            _ => break,
        }
    }
    start.truncate(4096);
    let cookies = jar.cookies(answer.url());
    let cookies = cookies.as_ref().and_then(|c| c.to_str().ok());
    Ok(with_findings(&url, &String::from_utf8_lossy(&start), cookies))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_the_server_said_goes_to_the_player() {
        let hls = "#EXTM3U\n#EXT-X-VERSION:3\n";
        let found = parse(&with_findings("http://h/x|Cookie=a=1&User-Agent=B", hls, Some("pass=abc")));
        assert_eq!(found.header("Cookie"), Some("a=1; pass=abc"));
        assert_eq!(found.header("User-Agent"), Some("B"));
        assert!(found.mpv_options().ends_with("demuxer-lavf-format=hls"));
        // A list of channels, a video or an error page tell nothing.
        for text in ["#EXTM3U\n#EXTINF:-1,One\nhttp://h/1", "G@\u{0}", "<html>"] {
            assert_eq!(with_findings("http://h/x", text, None), "http://h/x");
        }
    }

    const KEY: &str = "00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100";
    const LOCKED: &str = "https://h/a.mpd|drmScheme=widevine&drmLicense=https://lic/wv?id=7&provider=x&Referer=http://r/";

    #[test]
    fn plain_addresses_stay_as_they_are() {
        for url in ["http://h/live/u/p/1.ts", "http://h/a|b.ts", "E:\\films\\a.mp4"] {
            assert_eq!(parse(url), StreamAddress { url: url.into(), ..Default::default() });
            assert_eq!(with_props(url, vec![]), url);
            assert_eq!(parse(url).loadfile_args(), vec![url.to_string()]);
        }
    }

    #[test]
    fn playlist_lines_win_over_the_address() {
        let mut props = props_from_line("#EXTVLCOPT:http-user-agent=Vlc/1, two");
        props.extend(props_from_line(r#"#EXTHTTP:{"cookie":"a=b; c=d"}"#));
        let made = with_props("http://h/x.m3u8|User-Agent=Pipe&Referer=http://r/", props);
        let parsed = parse(&made);
        assert_eq!(parsed.url, "http://h/x.m3u8");
        assert_eq!(parsed.header("User-Agent"), Some("Vlc/1, two"));
        assert_eq!(parsed.header("Referer"), Some("http://r/"));
        assert_eq!(parsed.header("Cookie"), Some("a=b; c=d"));
        assert_eq!(
            parsed.mpv_options(),
            "user-agent=%10%Vlc/1, two,referrer=%9%http://r/,http-header-fields=%16%Cookie: a=b; c=d"
        );
    }

    #[test]
    fn published_keys_reach_the_player_and_licence_servers_do_not() {
        let mut props = props_from_line("#KODIPROP:inputstream.adaptive.license_type=clearkey");
        props.extend(props_from_line(&format!("#KODIPROP:inputstream.adaptive.license_key={}", KEY)));
        let parsed = parse(&with_props("https://h/a.mpd", props));
        assert_eq!(parsed.keys.len(), 1);
        assert!(parsed.headers.is_empty());
        assert!(parsed.mpv_options().contains("cenc_decryption_keys=%65%00112233445566778899aabbccddeeff=ffee"));
        let locked = parse(LOCKED);
        assert!(locked.keys.is_empty());
        assert_eq!(locked.headers, vec![("Referer".to_string(), "http://r/".to_string())]);
        let json = props_from_line(r#"#KODIPROP:inputstream.adaptive.drm={"org.w3.clearkey":{"license":{"keyids":{"00112233445566778899aabbccddeeff":"ffeeddccbbaa99887766554433221100"}}}}"#);
        assert_eq!(parse(&with_props("https://h/a.mpd", json)).keys.len(), 1);
    }

    #[test]
    fn a_key_server_is_asked_only_for_clearkey() {
        let server = "https://k/key.php?id=7&token=x";
        let of = |kind: &str| parse(&with_props("https://h/a.mpd", vec![("license_type".into(), kind.into()), ("license_key".into(), server.into())])).key_server;
        assert_eq!(of("clearkey").as_deref(), Some(server));
        assert_eq!(of("org.w3.clearkey").as_deref(), Some(server));
        assert_eq!(of("com.widevine.alpha"), None);
        assert_eq!(parse(&format!("https://h/a.mpd|license_type=clearkey&license_key={}", KEY)).key_server, None);
    }

    #[test]
    fn says_when_it_is_widevine() {
        assert_eq!(no_key(r#"<ContentProtection schemeIdUri="urn:uuid:EDEF8BA9-79D6-4ACE-A3C8-27DCD51D21ED">"#), "Locked with Widevine");
        assert_eq!(no_key("<MPD>"), "The key server gave no key");
    }

    #[test]
    fn a_stream_without_a_lock_needs_no_key() {
        use std::io::{Read, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let host = format!("http://{}", server.local_addr().unwrap());
        // One request only: a second one, for the key, would find nobody.
        let asked = std::thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let mut buffer = [0u8; 2048];
            let n = stream.read(&mut buffer).unwrap();
            stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 8\r\nSet-Cookie: pass=abc; Path=/\r\nConnection: close\r\n\r\n#EXTM3U\n").unwrap();
            String::from_utf8_lossy(&buffer[..n]).lines().next().unwrap_or_default().to_string()
        });
        let url = format!("{host}/a.m3u8|license_type=clearkey&license_key={}", percent_encode(&format!("{host}/key")));
        let opened = parse(&tauri::async_runtime::block_on(with_keys(url, None)).unwrap());
        assert_eq!((opened.url, opened.headers.first().map(|(_, v)| v.as_str())), (format!("{host}/a.m3u8"), Some("pass=abc")));
        assert_eq!(asked.join().unwrap(), "GET /a.m3u8 HTTP/1.1");
    }

    #[test]
    fn key_ids_and_every_form_of_an_answer() {
        let mpd = r#"<A cenc:default_KID="00112233-4455-6677-8899-AABBCCDDEEFF"/><B cenc:default_KID='00112233-4455-6677-8899-aabbccddeeff'/><C default_KID="x"/>"#;
        assert_eq!(key_ids(mpd), ["00112233445566778899aabbccddeeff"]);
        let pair = ("00112233445566778899aabbccddeeff".to_string(), "ffeeddccbbaa99887766554433221100".to_string());
        for answer in [
            r#"{"keys":[{"kty":"oct","kid":"ABEiM0RVZneImaq7zN3u_w","k":"_-7dzLuqmYh3ZlVEMyIRAA"}],"type":"temporary"}"#,
            r#"{"keys":[{"kid":"ABEiM0RVZneImaq7zN3u/w==","k":"/+7dzLuqmYh3ZlVEMyIRAA=="}]}"#,
            r#"{"00112233445566778899aabbccddeeff":"ffeeddccbbaa99887766554433221100"}"#,
            KEY,
        ] {
            assert_eq!(clear_keys(answer), [pair.clone()], "{answer}");
        }
        for nothing in ["", "<html>no</html>", r#"{"keys":[]}"#, r#"{"error":"token"}"#] {
            assert!(clear_keys(nothing).is_empty());
        }
    }

    #[test]
    fn a_value_cannot_bring_its_own_header() {
        assert!(parse("http://h/1|Cookie=a%0D%0AX-Evil: 1").headers.is_empty());
    }
}
