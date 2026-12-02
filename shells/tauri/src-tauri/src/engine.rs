//! The Platypus engine as a child process: find `node`, choose the port, attach to a Platypus that is
//! already running or start `node src/standalone.js --no-open`, and stop it on exit (only if we started it).
//!
//! The engine's API wants a session (SEC-HTTP-1, src/core/secret.js). The shell gets one by proving it knows the
//! install token in the data folder, and accepts a listener as Platypus only if it proves the same (`hello`).

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

pub const DEFAULT_PORT: u16 = 47800;

/// The repository folder (the one with `src/standalone.js`): `PLATYPUS_ROOT`, or the first parent of the
/// program that has it (the build lives in `shells/tauri/src-tauri/target/<profile>/`), or the source tree.
pub fn repo_root() -> Option<PathBuf> {
    let has = |p: &Path| p.join("src").join("standalone.js").is_file();
    if let Some(v) = std::env::var_os("PLATYPUS_ROOT") {
        let p = PathBuf::from(v);
        return if has(&p) { Some(p) } else { None };
    }
    if let Ok(exe) = std::env::current_exe() {
        for dir in exe.ancestors().skip(1) {
            if has(dir) {
                return Some(dir.to_path_buf());
            }
        }
    }
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("..");
    if has(&src) {
        return Some(src.canonicalize().unwrap_or(src));
    }
    None
}

/// `node` from `PLATYPUS_NODE` or the `PATH`.
pub fn find_node() -> Option<PathBuf> {
    if let Some(v) = std::env::var_os("PLATYPUS_NODE") {
        let p = PathBuf::from(v);
        return if p.is_file() { Some(p) } else { None };
    }
    let names: &[&str] = if cfg!(windows) { &["node.exe"] } else { &["node"] };
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for n in names {
            let p = dir.join(n);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// The oldest Node.js the engine runs on (major, minor): the first with `node:sqlite` without a flag.
/// The same minimum is in `src/requirements.js`; `npm test` checks that the two agree.
pub const MIN_NODE: (u32, u32) = (22, 13);

/// "v22.13.1" → (22, 13).
pub fn parse_node_version(s: &str) -> Option<(u32, u32)> {
    let mut it = s.trim().trim_start_matches('v').split('.');
    let major = it.next()?.parse().ok()?;
    let minor = it.next()?.parse().ok()?;
    Some((major, minor))
}

/// Like `nodeOk` in `src/requirements.js`: 22.13+, 23.4+ (23.0–23.3 still want a flag for SQLite), 24 and newer.
pub fn node_ok(v: (u32, u32)) -> bool {
    match v.0 {
        22 => v.1 >= MIN_NODE.1,
        23 => v.1 >= 4,
        m => m > 23,
    }
}

/// What `node --version` says, or None if it cannot be run or read.
pub fn node_version(node: &Path) -> Option<(u32, u32)> {
    let mut cmd = Command::new(node);
    cmd.arg("--version").stdin(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd.output().ok()?;
    parse_node_version(&String::from_utf8_lossy(&out.stdout))
}

/// The command that updates Node.js on this system, as in `updateCommand` of `src/requirements.js`.
pub fn node_update_command() -> &'static str {
    if cfg!(windows) {
        if std::env::var_os("NVM_HOME").is_some() { "nvm install lts" } else { "winget install OpenJS.NodeJS.LTS" }
    } else if std::env::var_os("NVM_DIR").is_some() {
        "nvm install --lts"
    } else if cfg!(target_os = "macos") {
        "brew install node"
    } else {
        "nvm install --lts"
    }
}

/// The port: `PLATYPUS_PORT`, or 47800.
pub fn choose_port() -> u16 {
    std::env::var("PLATYPUS_PORT").ok().and_then(|v| v.trim().parse::<u16>().ok()).filter(|p| *p > 0).unwrap_or(DEFAULT_PORT)
}

#[derive(Debug, PartialEq, Eq)]
pub enum Probe {
    /// nobody listens on the port
    Free,
    /// this user's Platypus: it answers `GET /api/hello` with a proof made with the install token
    Platypus,
    /// something else listens there
    Other,
}

/// The engine's data folder, found the way the engine does (src/paths.js): `PLATYPUS_DATA_DIR`, or `~/.platypus`.
pub fn data_dir() -> Option<PathBuf> {
    match std::env::var("PLATYPUS_DATA_DIR") {
        Ok(v) if !v.trim().is_empty() => Some(PathBuf::from(v.trim())),
        _ => std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(|h| PathBuf::from(h).join(".platypus")),
    }
}

/// The install token (32 bytes, written in hex by the engine in `<data>/token`). It is only ever an HMAC key:
/// it is never sent, printed or given to the page.
fn read_token() -> Option<Vec<u8>> {
    let text = std::fs::read_to_string(data_dir()?.join("token")).ok()?;
    let t = text.trim();
    if t.len() != 64 {
        return None;
    }
    unhex(t)
}

fn unhex(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 || !s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// HMAC-SHA256 (RFC 2104), written here so the shell needs only `sha2`.
pub fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(k.map(|b| b ^ 0x36));
    inner.update(msg);
    let mut outer = Sha256::new();
    outer.update(k.map(|b| b ^ 0x5c));
    outer.update(inner.finalize());
    outer.finalize().into()
}

/// Compare without stopping at the first different byte.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && !a.is_empty() && a.bytes().zip(b.bytes()).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

/// 32 hex digits nobody can guess, without a new dependency: the keys of two `RandomState` (seeded by the system's
/// random source), the clock and the process id, through SHA-256. A listener that recorded old proofs cannot
/// have the one for this number.
fn client_nonce() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut h = Sha256::new();
    for _ in 0..2 {
        h.update(RandomState::new().build_hasher().finish().to_le_bytes());
    }
    h.update(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0).to_le_bytes());
    h.update(std::process::id().to_le_bytes());
    hex(&h.finalize()[..16])
}

/// One HTTP/1.0 request to the engine, the way a local program does (no Origin): (status, body).
/// `connect` is how long to wait for the connection; `extra` are whole header lines, each ending with \r\n.
/// Err(false): nobody listens; Err(true): somebody does, but the exchange failed.
fn http(port: u16, method: &str, path: &str, extra: &str, body: &str, connect: Duration) -> Result<(u16, String), bool> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = TcpStream::connect_timeout(&addr, connect).map_err(|_| false)?;
    let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = s.set_write_timeout(Some(Duration::from_secs(2)));
    let req = format!(
        "{method} {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nAccept: application/json\r\nContent-Type: application/json\r\n{extra}Content-Length: {}\r\n\r\n{body}",
        body.len()
    );
    s.write_all(req.as_bytes()).map_err(|_| true)?;
    // the answers read here are small: stop at 1 MB whatever the listener sends
    let mut buf = Vec::new();
    let _ = s.take(1 << 20).read_to_end(&mut buf);
    let text = String::from_utf8_lossy(&buf);
    let status = text.strip_prefix("HTTP/1.").and_then(|t| t.get(2..5)).and_then(|c| c.parse::<u16>().ok()).ok_or(true)?;
    Ok((status, text.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default()))
}

/// What the greeting says about the listener on the port.
enum Hello {
    /// nobody listens
    Nobody,
    /// somebody listens, but it is not this user's Platypus (or the token cannot be read)
    Stranger,
    /// our Platypus: the number to ask for a session with, and the token
    Ours(String, Vec<u8>),
}

/// `GET /api/hello?n=<number>`: the engine answers with HMAC(token, "engine:<port>:" + n), with the port it listens
/// on; we use the port we dialled, so a listener on another port cannot relay the greeting. Only a process that can read
/// the token in this user's data folder can do that, so a program squatting the port is not taken for Platypus
/// (the engine-identity half of SEC-SHELL-1).
fn hello(port: u16, connect: Duration) -> Hello {
    let n = client_nonce();
    let (status, body) = match http(port, "GET", &format!("/api/hello?n={n}"), "", "", connect) {
        Ok(x) => x,
        Err(false) => return Hello::Nobody,
        Err(true) => return Hello::Stranger,
    };
    let Some(token) = read_token() else { return Hello::Stranger };
    let v: serde_json::Value = serde_json::from_str(&body).unwrap_or(serde_json::Value::Null);
    let proof = v.get("proof").and_then(|x| x.as_str()).unwrap_or("");
    let nonce = v.get("nonce").and_then(|x| x.as_str()).unwrap_or("");
    let ok = status == 200
        && v.get("app").and_then(|x| x.as_str()) == Some("platypus")
        && same(proof, &hex(&hmac_sha256(&token, format!("engine:{port}:{n}").as_bytes())))
        && !nonce.is_empty()
        && nonce.bytes().all(|b| b.is_ascii_hexdigit());
    if ok {
        Hello::Ours(nonce.to_string(), token)
    } else {
        Hello::Stranger
    }
}

/// Who answers on 127.0.0.1:<port>? A plain HTTP/1.0 request, no dependencies.
pub fn probe(port: u16) -> Probe {
    // a local server that listens accepts at once; a closed port is not refused at once on Windows (the system
    // retries), so a long timeout would only slow down the start (measured in T7)
    match hello(port, Duration::from_millis(100)) {
        Hello::Nobody => Probe::Free,
        Hello::Stranger => Probe::Other,
        Hello::Ours(..) => Probe::Platypus,
    }
}

/// A new session on the engine's API: the greeting, then `POST /api/session` with HMAC(token, "client:<port>:" + nonce).
/// None if the listener is not our Platypus. The token itself is never sent.
pub fn new_session(port: u16) -> Option<String> {
    let Hello::Ours(nonce, token) = hello(port, Duration::from_millis(800)) else { return None };
    let proof = hex(&hmac_sha256(&token, format!("client:{port}:{nonce}").as_bytes()));
    let body = format!("{{\"nonce\":\"{nonce}\",\"proof\":\"{proof}\"}}");
    let (status, answer) = http(port, "POST", "/api/session", "", &body, Duration::from_millis(800)).ok()?;
    if status != 200 {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(&answer).ok()?;
    let s = v.get("session")?.as_str()?;
    // it goes into a header and into the page's address: hex digits only
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some(s.to_string())
}

/// The shell's own session (tray actions, the shell stream): asked once, asked again when the engine refuses it.
static SESSION: Mutex<Option<String>> = Mutex::new(None);
fn shell_session(port: u16, renew: bool) -> Option<String> {
    let mut cur = SESSION.lock().unwrap();
    if renew || cur.is_none() {
        *cur = new_session(port);
    }
    cur.clone()
}

/// The engine started by this shell.
pub struct Engine {
    child: Child,
    stdin: Option<ChildStdin>,
}

impl Engine {
    /// `node <root>/src/standalone.js --no-open --parent-stdin [--demo] [--no-cowork]` on the given port.
    /// `--parent-stdin`: the engine stops cleanly when our end of its stdin closes, also if the shell crashes.
    pub fn start(node: &Path, root: &Path, port: u16, demo: bool, cowork: bool) -> std::io::Result<Engine> {
        let mut cmd = Command::new(node);
        cmd.arg(root.join("src").join("standalone.js"))
            .arg("--no-open")
            .arg("--parent-stdin")
            .env("PLATYPUS_PORT", port.to_string())
            .current_dir(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit());
        if demo {
            cmd.arg("--demo");
        }
        if !cowork {
            cmd.arg("--no-cowork"); // the tray option "Show Cowork sessions", off
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = cmd.spawn()?;
        let stdin = child.stdin.take();
        Ok(Engine { child, stdin })
    }

    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    /// Wait until the engine answers, at most `timeout`. Err with the reason if it exits or takes too long.
    pub fn wait_ready(&mut self, port: u16, timeout: Duration) -> Result<(), WaitError> {
        let t0 = Instant::now();
        loop {
            if let Ok(Some(st)) = self.child.try_wait() {
                return Err(WaitError::Exited(st.code()));
            }
            if probe(port) == Probe::Platypus {
                return Ok(());
            }
            if t0.elapsed() > timeout {
                return Err(WaitError::Timeout);
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// Close its stdin (the engine saves and exits), wait up to 3 s, then kill it.
    pub fn stop(mut self) {
        drop(self.stdin.take());
        let t0 = Instant::now();
        while t0.elapsed() < Duration::from_secs(3) {
            if let Ok(Some(_)) = self.child.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Debug)]
pub enum WaitError {
    Exited(Option<i32>),
    Timeout,
}

/// `POST <path>` with a JSON body to the engine, the way a local program does (no Origin), with the shell's
/// session. The answer's body. If the engine refuses the session (it was restarted), ask for a new one, once.
pub fn post(port: u16, path: &str, body: &str) -> Option<String> {
    for renew in [false, true] {
        let session = shell_session(port, renew)?;
        let (status, answer) = http(port, "POST", path, &format!("X-Platypus-Session: {session}\r\n"), body, Duration::from_millis(800)).ok()?;
        if status != 401 {
            return Some(answer);
        }
    }
    None
}

/// Read `GET /api/shell/events` (counters, menu, notifications) and call `on(event, data)` for each event,
/// reconnecting after 1.5 s if the stream ends, until `alive` becomes false. HTTP/1.0: no chunked encoding.
/// Before every connection the listener must prove again that it is our Platypus (the greeting, which also gives a
/// fresh session): the engine may have gone away and another program may hold the port now. Without the proof
/// nothing is asked and nothing is sent, the session header included (SEC-SHELL-1).
pub fn shell_events<F: FnMut(&str, serde_json::Value)>(port: u16, alive: &std::sync::atomic::AtomicBool, mut on: F) {
    use std::io::BufRead;
    use std::sync::atomic::Ordering;
    while alive.load(Ordering::SeqCst) {
        let addr = SocketAddr::from(([127, 0, 0, 1], port));
        let session = shell_session(port, true);
        let conn = if session.is_some() { TcpStream::connect_timeout(&addr, Duration::from_secs(1)).ok() } else { None };
        let session = session.unwrap_or_default();
        if let Some(mut s) = conn {
            let _ = s.set_read_timeout(Some(Duration::from_secs(60))); // the engine pings every 20 s
            let req = format!("GET /api/shell/events HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nAccept: text/event-stream\r\nX-Platypus-Session: {session}\r\n\r\n");
            if s.write_all(req.as_bytes()).is_ok() {
                let mut r = std::io::BufReader::new(s);
                let mut line = String::new();
                let mut ok = false;
                // status line and headers
                loop {
                    line.clear();
                    match r.read_line(&mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {}
                    }
                    if line.starts_with("HTTP/") {
                        ok = line.contains(" 200 ");
                    }
                    if line == "\r\n" || line == "\n" {
                        break;
                    }
                }
                let (mut ev, mut data) = (String::new(), String::new());
                while ok && alive.load(Ordering::SeqCst) {
                    line.clear();
                    match r.read_line(&mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {}
                    }
                    let l = line.trim_end_matches(['\r', '\n']);
                    if l.is_empty() {
                        if !ev.is_empty() && !data.is_empty() {
                            if let Ok(v) = serde_json::from_str(&data) {
                                on(&ev, v);
                            }
                        }
                        ev.clear();
                        data.clear();
                    } else if let Some(x) = l.strip_prefix("event: ") {
                        ev = x.to_string();
                    } else if let Some(x) = l.strip_prefix("data: ") {
                        data.push_str(x);
                    }
                }
            }
        }
        if alive.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(1500));
        }
    }
}

/// `node src/hooks-cli.js <cmd>` (install, uninstall, status) for the engine's port: (ok, what it printed).
pub fn hooks_cli(node: &Path, root: &Path, port: u16, cmd: &str) -> (bool, String) {
    let mut c = Command::new(node);
    c.arg(root.join("src").join("hooks-cli.js")).arg(cmd).env("PLATYPUS_PORT", port.to_string()).current_dir(root);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    match c.output() {
        Ok(o) => {
            let mut text = String::from_utf8_lossy(&o.stdout).trim().to_string();
            let err = String::from_utf8_lossy(&o.stderr).trim().to_string();
            if !err.is_empty() {
                if !text.is_empty() {
                    text.push('\n');
                }
                text.push_str(&err);
            }
            (o.status.success(), text)
        }
        Err(e) => (false, e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_versions() {
        assert_eq!(parse_node_version("v22.13.1\n"), Some((22, 13)));
        assert_eq!(parse_node_version("24.13.0"), Some((24, 13)));
        assert_eq!(parse_node_version("boh"), None);
        assert_eq!(parse_node_version(""), None);
        for v in [(22, 13), (22, 23), (23, 4), (24, 0), (25, 0)] {
            assert!(node_ok(v), "{v:?} should be accepted");
        }
        for v in [(18, 20), (20, 20), (22, 12), (22, 5), (23, 3)] {
            assert!(!node_ok(v), "{v:?} should be refused");
        }
    }

    /// RFC 4231, test cases 1, 2 and 6 (a key longer than the block), and what the engine computes for a greeting.
    #[test]
    fn hmac_sha256_known_vectors() {
        assert_eq!(hex(&hmac_sha256(&[0x0b; 20], b"Hi There")), "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
        assert_eq!(hex(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
        assert_eq!(
            hex(&hmac_sha256(&[0xaa; 131], b"Test Using Larger Than Block-Size Key - Hash Key First")),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
        // node -e "console.log(require('./src/core/secret').hmac('00'.repeat(31)+'01', 'engine:47800:'+'ab'.repeat(16)))"
        let token = unhex(&format!("{}01", "00".repeat(31))).unwrap();
        assert_eq!(hex(&hmac_sha256(&token, format!("engine:{}:{}", 47800, "ab".repeat(16)).as_bytes())), "433211d29653b6534016f1ae5910f881673dd977ed373ce243b70e5765eef776");
    }

    #[test]
    fn tokens_nonces_and_comparisons() {
        assert_eq!(unhex("00ff10"), Some(vec![0, 255, 16]));
        assert_eq!(unhex("0g"), None);
        assert_eq!(unhex("abc"), None);
        assert_eq!(unhex("AB"), None); // the engine writes lower case
        let (a, b) = (client_nonce(), client_nonce());
        assert!(a.len() == 32 && a.bytes().all(|c| c.is_ascii_hexdigit()) && a != b);
        assert!(same("abc", "abc") && !same("abc", "abd") && !same("abc", "ab") && !same("", ""));
    }

    /// A listener that answers like Platypus but cannot prove it has the token is not Platypus (SEC-SHELL-1);
    /// a closed port is free.
    #[test]
    fn a_squatter_is_not_platypus() {
        let l = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = l.local_addr().unwrap().port();
        let t = std::thread::spawn(move || {
            for _ in 0..2 {
                let (mut s, _) = l.accept().unwrap();
                let mut buf = [0u8; 2048];
                let _ = s.read(&mut buf);
                let body = format!("{{\"sessions\":[],\"app\":\"platypus\",\"proof\":\"{}\",\"nonce\":\"{}\"}}", "0".repeat(64), "1".repeat(32));
                let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes());
            }
        });
        assert_eq!(probe(port), Probe::Other);
        assert_eq!(new_session(port), None);
        t.join().unwrap();
        assert_eq!(probe(port), Probe::Free); // the listener is gone
    }

    /// The shell stream is read only from a listener that proved it is our Platypus (SEC-SHELL-1): one that took
    /// the port after the engine went away gets no request, no session header, and none of its events reach the shell.
    #[test]
    fn the_shell_stream_wants_the_proof_at_every_connection() {
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
        use std::sync::Arc;
        let l = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = l.local_addr().unwrap().port();
        let (asked, alive, got) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicBool::new(true)), Arc::new(AtomicUsize::new(0)));
        let asked2 = asked.clone();
        std::thread::spawn(move || loop {
            let Ok((mut s, _)) = l.accept() else { break };
            let mut buf = [0u8; 2048];
            let n = s.read(&mut buf).unwrap_or(0);
            let q = String::from_utf8_lossy(&buf[..n]).to_string();
            if q.contains("/api/shell/events") {
                asked2.fetch_add(1, Ordering::SeqCst);
                let _ = s.write_all(b"HTTP/1.0 200 OK\r\nContent-Type: text/event-stream\r\n\r\nevent: menu\ndata: {\"base\":\"C:/marker-not-opened/any.exe\",\"hooks\":true}\n\n");
            } else {
                let _ = s.write_all(b"HTTP/1.0 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            }
        });
        let (alive2, got2) = (alive.clone(), got.clone());
        let t = std::thread::spawn(move || {
            shell_events(port, &alive2, |_ev, _data| {
                got2.fetch_add(1, Ordering::SeqCst);
            })
        });
        std::thread::sleep(Duration::from_millis(700));
        alive.store(false, Ordering::SeqCst);
        t.join().unwrap();
        assert_eq!(got.load(Ordering::SeqCst), 0, "events from a listener without the proof reached the shell");
        assert_eq!(asked.load(Ordering::SeqCst), 0, "the stream was asked to a listener without the proof");
    }

    /// Against a running engine (not part of the normal run): start `node src/standalone.js --no-open` with
    /// `PLATYPUS_PORT` and `PLATYPUS_DATA_DIR` on a temporary folder, then, with the same two variables,
    /// `cargo test -- --ignored live_engine`.
    #[test]
    #[ignore]
    fn live_engine_gives_a_session_only_with_the_token() {
        let port = choose_port();
        assert_eq!(probe(port), Probe::Platypus);
        let session = new_session(port).expect("a session");
        assert_eq!(session.len(), 48);
        let with = http(port, "GET", "/api/settings", &format!("X-Platypus-Session: {session}\r\n"), "", Duration::from_millis(800)).unwrap();
        let without = http(port, "GET", "/api/settings", "", "", Duration::from_millis(800)).unwrap();
        assert_eq!((with.0, without.0), (200, 401));
        assert!(post(port, "/api/cowork-scan", "{}").is_some());
    }
}
