//! The office window and the `window.officeApp` contract, the same as Electron's (src/preload.js, src/main.js).
//!
//! Security (decided in T1, see the plan's Journal): the page is served by the engine on http://127.0.0.1:<port>.
//! It gets `window.officeApp` from an initialisation script that checks the origin, and its `invoke` reaches only
//! the commands below, through a capability built here with the exact origin. No `window.__TAURI__`, no core or
//! plugin permissions, and no command takes a path, a URL or a command line.
//!
//! One difference from Electron: no `onPower`. This shell has no power events, so the page polls `getPower()`
//! (P5 of docs/plans/2.16-performance.md, docs/plans/2.16-energy-contract.md).

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::ipc::CapabilityBuilder;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Size, State, Url, UserAttentionType, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_opener::OpenerExt;

use crate::engine::Engine;

pub const LABEL: &str = "main";
/// `--smoke`: exit with 0 as soon as the window has loaded the office (see main.rs).
pub static SMOKE: AtomicBool = AtomicBool::new(false);
/// The commands the page may call: one `allow-<command>` permission each (see build.rs).
const PAGE_COMMANDS: &[&str] = &[
    "minimize",
    "close",
    "toggle_maximize",
    "is_maximized",
    "toggle_pin",
    "get_pin",
    "set_counts",
    "set_widget",
    "office_power",
    "office_session",
];

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Config {
    /// always on top
    pub pin: bool,
    /// the tray option "Notifications for permission requests" (per shell, like Electron's `cfg.notify`)
    pub notify: bool,
    /// the tray option "Show Cowork sessions": passed to the engine when this shell starts it
    pub show_cowork: bool,
    /// already asked once whether to connect to Claude Code
    pub asked_hooks: bool,
    /// the window's last normal position and size (physical pixels), like Electron's `cfg.bounds`
    pub bounds: Option<Bounds>,
}
impl Default for Config {
    fn default() -> Self {
        Config { pin: true, notify: true, show_cowork: true, asked_hooks: false, bounds: None }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// The saved position counts only if the top of the window (where you drag it) falls at least a bit inside a
/// screen connected now; the size never exceeds the main screen. The same rule as `fitBounds` in src/bounds.js.
/// `areas[0]` is the main screen's work area. Returns the size and, if usable, the position.
pub fn fit_bounds(b: Bounds, areas: &[Area]) -> (u32, u32, Option<(i32, i32)>) {
    const MIN_VISIBLE_W: i64 = 120;
    const MIN_VISIBLE_H: i64 = 40;
    let Some(main) = areas.first() else { return (b.width, b.height, Some((b.x, b.y))) };
    let (w, h) = (b.width.min(main.width), b.height.min(main.height));
    let visible = areas.iter().any(|a| {
        let ix = (b.x as i64 + w as i64).min(a.x as i64 + a.width as i64) - (b.x as i64).max(a.x as i64);
        let iy = (b.y as i64 + MIN_VISIBLE_H).min(a.y as i64 + a.height as i64) - (b.y as i64).max(a.y as i64);
        ix >= MIN_VISIBLE_W && iy >= MIN_VISIBLE_H
    });
    (w, h, if visible { Some((b.x, b.y)) } else { None })
}

/// Native Wayland (Linux): no always on top and no window position, as in Electron (`WAYLAND` in src/main.js).
/// `GDK_BACKEND=x11` runs the shell in XWayland, where both work.
pub fn wayland() -> bool {
    cfg!(target_os = "linux")
        && std::env::var_os("WAYLAND_DISPLAY").is_some()
        && std::env::var("GDK_BACKEND").map(|v| !v.contains("x11")).unwrap_or(true)
}
/// On native Wayland the PIN is off, whatever was saved (like `pinState()` in Electron).
pub fn pin_state(cfg: &Config) -> bool {
    !wayland() && cfg.pin
}

#[derive(Default, Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Counts {
    pub sessions: u32,
    pub agents: u32,
    pub busy: u32,
    pub waiting: u32,
}

pub struct Shell {
    port: AtomicU16,
    pub engine: Mutex<Option<Engine>>,
    data: PathBuf,
    pub cfg: Mutex<Config>,
    /// position and size before mini mode; Some while the window is the small strip
    widget: Mutex<Option<(PhysicalPosition<i32>, PhysicalSize<u32>)>>,
    /// how the window was when it became the strip: maximized, full screen. Leaving mini mode puts them back.
    widget_was: Mutex<(bool, bool)>,
    maximized: AtomicBool,
    shown: AtomicBool,
    /// increases at every move or resize: the position is saved 400 ms after the last one
    moves: std::sync::atomic::AtomicU64,
    pub counts: Mutex<Counts>,
    /// the tray menu's state and texts, from the engine
    pub menu: Mutex<crate::tray::MenuState>,
    /// the floor of the last notification: shown the next time the window is opened (a click on a toast
    /// cannot be intercepted)
    pub pending_goto: Mutex<Option<(String, Instant)>>,
    /// false once the app is quitting: the stream reader stops
    pub alive: AtomicBool,
}

impl Shell {
    pub fn new(data: PathBuf) -> Shell {
        let cfg = std::fs::read_to_string(data.join("config.json"))
            .ok()
            .and_then(|s| serde_json::from_str::<Config>(s.trim_start_matches('\u{feff}')).ok()) // also if saved with a BOM
            .unwrap_or_default();
        Shell {
            port: AtomicU16::new(0),
            engine: Mutex::new(None),
            data,
            cfg: Mutex::new(cfg),
            widget: Mutex::new(None),
            widget_was: Mutex::new((false, false)),
            maximized: AtomicBool::new(false),
            shown: AtomicBool::new(false),
            moves: std::sync::atomic::AtomicU64::new(0),
            counts: Mutex::new(Counts::default()),
            menu: Mutex::new(Default::default()),
            pending_goto: Mutex::new(None),
            alive: AtomicBool::new(true),
        }
    }
    pub fn port(&self) -> u16 {
        self.port.load(Ordering::SeqCst)
    }
    pub fn set_port(&self, p: u16) {
        self.port.store(p, Ordering::SeqCst)
    }
    pub fn save_cfg(&self) {
        let cfg = self.cfg.lock().unwrap().clone();
        let _ = std::fs::create_dir_all(&self.data);
        if let Ok(s) = serde_json::to_string_pretty(&cfg) {
            let _ = std::fs::write(self.data.join("config.json"), s);
        }
    }
    pub fn pin(&self) -> bool {
        pin_state(&self.cfg.lock().unwrap())
    }
    pub fn origin(&self) -> String {
        format!("http://127.0.0.1:{}", self.port())
    }
    /// An address of the office with a new session (SEC-HTTP-1), like `officeUrl` in src/main.js: for the window.
    /// Without a session the page says it is locked.
    pub fn office_url(&self, path: &str) -> String {
        match crate::engine::new_session(self.port()) {
            Some(s) => format!("{}{path}#s={s}", self.origin()),
            None => format!("{}{path}", self.origin()),
        }
    }
    /// An address of the office for the browser, like `browserUrl` in src/main.js. It goes through the system opener,
    /// where other users may read it (process arguments on Linux and macOS): it carries a ticket that is valid once
    /// and for 30 seconds, which the page trades for its session, never the session itself.
    pub fn browser_url(&self, path: &str) -> String {
        let ticket = crate::engine::post(self.port(), "/api/ticket", "{}")
            .and_then(|b| serde_json::from_str::<serde_json::Value>(&b).ok())
            .and_then(|v| v.get("ticket").and_then(|t| t.as_str()).map(str::to_string))
            .filter(|t| !t.is_empty() && t.bytes().all(|b| b.is_ascii_hexdigit()));
        match ticket {
            Some(t) => format!("{}{path}#t={t}", self.origin()),
            None => format!("{}{path}", self.origin()),
        }
    }
}

/// The language of the few messages the shell writes by itself before the engine runs: the office option
/// (`lang` in the engine's settings.json), else the system's. Like `resolveLang` in src/i18n/index.js.
pub fn italian() -> bool {
    let dir = match std::env::var("PLATYPUS_DATA_DIR") {
        Ok(v) if !v.trim().is_empty() => Some(PathBuf::from(v.trim())),
        _ => home_dir().map(|h| h.join(".platypus")),
    };
    if let Some(lang) = dir
        .and_then(|d| std::fs::read_to_string(d.join("settings.json")).ok())
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("lang").and_then(|l| l.as_str()).map(|s| s.to_string()))
    {
        if lang == "it" || lang == "en" {
            return lang == "it";
        }
    }
    sys_locale::get_locale().map(|l| l.to_lowercase().starts_with("it")).unwrap_or(false)
}
fn home_dir() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// A page of the office itself (the engine on its port): the same rule as `isOwnUrl` in src/urls.js.
pub fn is_own_url(u: &Url, port: u16) -> bool {
    u.scheme() == "http" && matches!(u.host_str(), Some("127.0.0.1") | Some("localhost")) && u.port() == Some(port)
}
/// An address that may go to the browser: the same rule as `isExternalUrl` in src/urls.js.
pub fn is_external_url(u: &Url) -> bool {
    matches!(u.scheme(), "http" | "https") && u.host_str().map(|h| !h.is_empty()).unwrap_or(false) && u.username().is_empty() && u.password().is_none()
}

/// The script that gives the page `window.officeApp`, before the page's own scripts, on every navigation.
fn init_script(origin: &str) -> String {
    format!(
        r#"(function () {{
  if (location.origin !== {origin}) return; // only the office's own pages
  var cbs = {{ maximized: [], goto: [] }};
  var call = function (cmd, args) {{
    var t = window.__TAURI_INTERNALS__;
    return t && t.invoke ? t.invoke(cmd, args || {{}}) : Promise.reject(new Error('no ipc'));
  }};
  var num = function (v) {{ v = Number(v); return v >= 0 && v < 1e6 ? Math.floor(v) : 0; }};
  var power = function (p) {{ return {{ battery: p && typeof p.battery === 'boolean' ? p.battery : null }}; }};
  Object.defineProperty(window, '__platypusShell', {{ value: Object.freeze({{
    emit: function (kind, value) {{ (cbs[kind] || []).forEach(function (f) {{ try {{ f(value); }} catch (e) {{}} }}); }}
  }}) }});
  Object.defineProperty(window, 'officeApp', {{ value: Object.freeze({{
    minimize: function () {{ call('minimize'); }},
    close: function () {{ call('close'); }},
    toggleMaximize: function () {{ return call('toggle_maximize'); }},
    isMaximized: function () {{ return call('is_maximized'); }},
    onMaximized: function (cb) {{ cbs.maximized.push(function (on) {{ cb(!!on); }}); }},
    togglePin: function () {{ return call('toggle_pin'); }},
    getPin: function () {{ return call('get_pin'); }},
    setCounts: function (c) {{ c = c || {{}}; call('set_counts', {{ sessions: num(c.sessions), agents: num(c.agents), busy: num(c.busy), waiting: num(c.waiting) }}); }},
    setWidget: function (on) {{ call('set_widget', {{ on: !!on }}); }},
    getPower: function () {{ return call('office_power').then(power, function () {{ return power(null); }}); }},
    session: function () {{ return call('office_session').then(function (s) {{ return String(s || ''); }}, function () {{ return ''; }}); }},
    onGoto: function (cb) {{ cbs.goto.push(function (sid) {{ cb(String(sid)); }}); }}
  }}) }});
}})();"#,
        origin = serde_json::to_string(origin).unwrap()
    )
}

/// Tell the page something (`maximized`, `goto`): a fixed call with JSON data, no event permissions needed.
pub fn emit(win: &WebviewWindow, kind: &str, value: serde_json::Value) {
    let js = format!(
        "window.__platypusShell && window.__platypusShell.emit({}, {})",
        serde_json::to_string(kind).unwrap(),
        value
    );
    let _ = win.eval(js);
}

pub fn open_window(app: &AppHandle) -> tauri::Result<()> {
    let shell = app.state::<Shell>();
    let port = shell.port();
    let origin = shell.origin();
    // the capability: only our commands, only for this window, only from the engine's exact origin
    let mut cap = CapabilityBuilder::new("office").local(false).remote(format!("{origin}/*")).window(LABEL);
    for c in PAGE_COMMANDS {
        cap = cap.permission(format!("allow-{}", c.replace('_', "-")));
    }
    // automatic checks only (see `report`): the page may also send back what it found
    if std::env::var_os("PLATYPUS_SNAPSHOT_JS").is_some() {
        cap = cap.permission("allow-report");
    }
    app.add_capability(cap)?;

    // the page gets its session in the address, after # (SEC-HTTP-1): renderer/session.js reads it and removes it
    let url: Url = shell.office_url("/").parse().expect("valid url");
    let opener = app.clone();
    let opener2 = app.clone();
    let mut b = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title("Platypus")
        .inner_size(980.0, 620.0)
        .min_inner_size(380.0, 260.0)
        .decorations(false)
        .always_on_top(shell.pin())
        .background_color(tauri::window::Color(11, 10, 18, 255))
        .visible(false)
        .initialization_script(init_script(&origin))
        // the window stays on the office's pages: another page must not get the commands
        .on_navigation(move |u| {
            if is_own_url(u, port) {
                return true;
            }
            if is_external_url(u) {
                let _ = opener.opener().open_url(u.as_str(), None::<&str>);
            }
            false
        })
        // window.open and target=_blank: external http(s) in the browser, never a new window here
        .on_new_window(move |u, _features| {
            if is_external_url(&u) && !is_own_url(&u, port) {
                let _ = opener2.opener().open_url(u.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        })
        .on_page_load(|w, p| {
            if p.event() == PageLoadEvent::Finished {
                let shell = w.state::<Shell>();
                if !shell.shown.swap(true, Ordering::SeqCst) {
                    let _ = w.show();
                    let _ = w.set_focus();
                    if SMOKE.load(Ordering::SeqCst) {
                        let how = if shell.engine.lock().unwrap().is_some() { "started" } else { "attached to" };
                        println!("[smoke] ok: {how} the engine on port {}, the window loaded the office", shell.port());
                        w.app_handle().exit(0);
                    }
                }
            }
        });
    // tests and development loops: the webview's data next to the shell's, not in the user's profile
    if let Ok(v) = std::env::var("PLATYPUS_DATA_DIR") {
        if !v.trim().is_empty() {
            b = b.data_directory(PathBuf::from(v.trim()).join("tauri").join("webview"));
        }
    }
    let win = b.build()?;
    restore_bounds(&win, &shell);
    let w2 = win.clone();
    win.on_window_event(move |ev| match ev {
        WindowEvent::Moved(_) => remember_bounds(&w2),
        // there is no "maximized" event: follow the real state on every resize, like Electron's maximize/unmaximize
        WindowEvent::Resized(_) => {
            remember_bounds(&w2);
            let now = w2.is_maximized().unwrap_or(false);
            let shell = w2.state::<Shell>();
            if shell.maximized.swap(now, Ordering::SeqCst) != now {
                emit(&w2, "maximized", serde_json::Value::Bool(now));
            }
        }
        WindowEvent::Focused(true) => {
            let _ = w2.request_user_attention(None);
        }
        _ => {}
    });
    crate::office::snapshot(app);
    Ok(())
}

/// Put the window where it was last time (still hidden), if that place is on a screen connected now.
fn restore_bounds(win: &WebviewWindow, shell: &Shell) {
    let Some(b) = shell.cfg.lock().unwrap().bounds else { return };
    let mut areas: Vec<Area> = Vec::new();
    let primary = win.primary_monitor().ok().flatten();
    let all = win.available_monitors().unwrap_or_default();
    for m in primary.iter().chain(all.iter()) {
        let wa = m.work_area();
        areas.push(Area { x: wa.position.x, y: wa.position.y, width: wa.size.width, height: wa.size.height });
    }
    let (w, h, pos) = fit_bounds(b, &areas);
    let _ = win.set_size(PhysicalSize::new(w, h));
    if let (Some((x, y)), false) = (pos, wayland()) {
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
}

/// After a move or a resize, save the normal position and size (not the mini strip, not maximized or minimised).
fn remember_bounds(win: &WebviewWindow) {
    let shell = win.state::<Shell>();
    if shell.widget.lock().unwrap().is_some() || win.is_maximized().unwrap_or(false) || win.is_fullscreen().unwrap_or(false) || win.is_minimized().unwrap_or(false) {
        return;
    }
    let (Ok(p), Ok(s)) = (win.outer_position(), win.inner_size()) else { return };
    if s.width == 0 || s.height == 0 {
        return;
    }
    {
        let mut c = shell.cfg.lock().unwrap();
        let prev = c.bounds;
        // on Wayland x/y are always 0: keep the saved ones (they serve in XWayland)
        let (x, y) = if wayland() { prev.map(|b| (b.x, b.y)).unwrap_or((0, 0)) } else { (p.x, p.y) };
        c.bounds = Some(Bounds { x, y, width: s.width, height: s.height });
    }
    let n = shell.moves.fetch_add(1, Ordering::SeqCst) + 1;
    let w = win.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(400));
        let shell = w.state::<Shell>();
        if shell.moves.load(Ordering::SeqCst) == n {
            shell.save_cfg();
        }
    });
}

// ---------------------------------------------------------------- commands from the page

#[tauri::command]
pub fn minimize(window: WebviewWindow) {
    let _ = window.minimize();
}

/// Like Electron: closing the window quits Platypus (and the engine, if this shell started it).
#[tauri::command]
pub fn close(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub fn toggle_maximize(window: WebviewWindow, shell: State<'_, Shell>) -> bool {
    if shell.widget.lock().unwrap().is_some() {
        // from the mini strip, first back to the normal size (not maximized again: the lines below decide)
        leave_widget(&window, &shell, true);
    }
    let was = window.is_maximized().unwrap_or(false);
    let _ = if was { window.unmaximize() } else { window.maximize() };
    !was
}

#[tauri::command]
pub fn is_maximized(window: WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[tauri::command]
pub fn toggle_pin(app: AppHandle, window: WebviewWindow, shell: State<'_, Shell>) -> bool {
    let on = toggle_pin_window(&window, &shell);
    crate::tray::rebuild(&app); // the tray's checkbox follows
    on
}

/// PIN from the page or from the tray menu: saved, and applied unless the window is the mini strip.
pub fn toggle_pin_window(window: &WebviewWindow, shell: &Shell) -> bool {
    if wayland() {
        return false; // see `wayland()`: the PIN stays off there
    }
    let on = {
        let mut c = shell.cfg.lock().unwrap();
        c.pin = !c.pin;
        c.pin
    };
    shell.save_cfg();
    if shell.widget.lock().unwrap().is_none() {
        let _ = window.set_always_on_top(on);
    }
    on
}

/// Bring the office to the front (tray, second start). If a notification arrived in the last two minutes,
/// go to its floor, like a click on the toast in Electron.
pub fn show_window(app: &AppHandle) {
    let Some(w) = app.get_webview_window(LABEL) else { return };
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_focus();
    let shell = app.state::<Shell>();
    let goto = shell.pending_goto.lock().unwrap().take();
    if let Some((sid, t)) = goto {
        if t.elapsed() < Duration::from_secs(120) {
            emit(&w, "goto", serde_json::Value::String(sid));
        }
    }
}

#[tauri::command]
pub fn get_pin(shell: State<'_, Shell>) -> bool {
    shell.pin()
}

#[tauri::command]
pub fn set_counts(window: WebviewWindow, shell: State<'_, Shell>, sessions: u32, agents: u32, busy: u32, waiting: u32) {
    let prev = {
        let mut c = shell.counts.lock().unwrap();
        let prev = *c;
        *c = Counts { sessions, agents, busy, waiting };
        prev
    };
    // someone waits for your OK: flash the window in the taskbar
    if waiting > prev.waiting && !window.is_focused().unwrap_or(false) {
        let _ = window.request_user_attention(Some(UserAttentionType::Informational));
    }
}

#[tauri::command]
pub fn set_widget(window: WebviewWindow, shell: State<'_, Shell>, on: bool) {
    widget(&window, &shell, on);
}

/// Whether the computer runs on battery: `true`, `false`, or `null` when unknown. The energy-saving mode's "auto" turns
/// on with `true` (P5 of docs/plans/2.16-performance.md). No events here: the page asks again every 60 s.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Power {
    pub battery: Option<bool>,
}

#[tauri::command]
pub fn office_power() -> Power {
    Power { battery: on_battery() }
}

/// Windows: `GetSystemPowerStatus` from kernel32 (no extra crate).
#[cfg(windows)]
fn on_battery() -> Option<bool> {
    /// SYSTEM_POWER_STATUS, as in winbase.h.
    #[repr(C)]
    #[derive(Default)]
    #[allow(dead_code)] // Windows fills all of it; only two fields are read
    struct SystemPowerStatus {
        ac_line_status: u8,
        battery_flag: u8,
        battery_life_percent: u8,
        system_status_flag: u8,
        battery_life_time: u32,
        battery_full_life_time: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemPowerStatus(status: *mut SystemPowerStatus) -> i32;
    }
    let mut s = SystemPowerStatus::default();
    // SAFETY: the struct has the C layout of SYSTEM_POWER_STATUS and lives for the whole call.
    if unsafe { GetSystemPowerStatus(&mut s) } == 0 {
        return None;
    }
    battery_from(s.ac_line_status, s.battery_flag)
}

/// Other systems: not known (the page treats it as "not on battery").
#[cfg(not(windows))]
fn on_battery() -> Option<bool> {
    None
}

/// ACLineStatus 0 = battery, 1 = mains, 255 = unknown; BatteryFlag 128 = no battery at all (a desktop), 255 = unknown.
#[cfg(any(windows, test))]
fn battery_from(ac_line_status: u8, battery_flag: u8) -> Option<bool> {
    if battery_flag != 255 && battery_flag & 128 != 0 {
        return Some(false);
    }
    match ac_line_status {
        0 => Some(true),
        1 => Some(false),
        _ => None,
    }
}

/// A new session for the page, when the engine refuses the one it has (renderer/session.js). Like the other
/// commands it is reachable only from the office's own origin in our window (the capability in `open_window`).
/// It talks to the engine, so it runs off the main thread.
#[tauri::command(async)]
pub fn office_session(app: AppHandle) -> String {
    crate::engine::new_session(app.state::<Shell>().port()).unwrap_or_default()
}

/// Automatic checks only: the snapshot script sends back what it found (see `snapshot`). The page gets
/// the permission for it only when PLATYPUS_SNAPSHOT_JS is set.
#[tauri::command]
pub fn report(text: String) {
    if std::env::var_os("PLATYPUS_SNAPSHOT_JS").is_some() {
        println!("[report] {}", text.chars().take(4000).collect::<String>());
    }
}

/// What mini mode does to the window: a trait so the tests can follow it without a real window.
pub trait StripWindow {
    fn maximized(&self) -> bool;
    fn leave_maximized(&self);
    fn maximize(&self);
    fn fullscreen(&self) -> bool;
    fn set_full(&self, on: bool);
    /// outer position and inner size
    fn place(&self) -> (PhysicalPosition<i32>, PhysicalSize<u32>);
    /// the scale factor and the work area (physical pixels) of the window's screen
    fn screen(&self) -> Option<(f64, Area)>;
    fn min_size(&self, w: f64, h: f64);
    fn resize(&self, s: PhysicalSize<u32>);
    fn move_to(&self, p: PhysicalPosition<i32>);
    fn on_top(&self, on: bool);
}

impl StripWindow for WebviewWindow {
    fn maximized(&self) -> bool {
        self.is_maximized().unwrap_or(false)
    }
    fn leave_maximized(&self) {
        let _ = self.unmaximize();
    }
    fn maximize(&self) {
        let _ = WebviewWindow::maximize(self);
    }
    fn fullscreen(&self) -> bool {
        self.is_fullscreen().unwrap_or(false)
    }
    fn set_full(&self, on: bool) {
        let _ = self.set_fullscreen(on);
    }
    fn place(&self) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
        (
            self.outer_position().unwrap_or(PhysicalPosition::new(0, 0)),
            self.inner_size().unwrap_or(PhysicalSize::new(980, 620)),
        )
    }
    fn screen(&self) -> Option<(f64, Area)> {
        let m = self.current_monitor().ok().flatten()?;
        let wa = m.work_area();
        Some((m.scale_factor(), Area { x: wa.position.x, y: wa.position.y, width: wa.size.width, height: wa.size.height }))
    }
    fn min_size(&self, w: f64, h: f64) {
        let _ = self.set_min_size(Some(Size::Logical(LogicalSize::new(w, h))));
    }
    fn resize(&self, s: PhysicalSize<u32>) {
        let _ = self.set_size(s);
    }
    fn move_to(&self, p: PhysicalPosition<i32>) {
        let _ = self.set_position(p);
    }
    fn on_top(&self, on: bool) {
        let _ = self.set_always_on_top(on);
    }
}

/// Mini mode: a small strip in the bottom-right corner of the window's screen, always on top. Leaving it puts the
/// window back as it was before: same place and size, maximized (or full screen) if it was, with the normal place
/// underneath. The same behaviour as Electron's src/mini.js.
///
/// `shell.widget` is changed first and never held while the window changes: unmaximize, resize and move fire Moved
/// and Resized on this same thread, and their handler (`remember_bounds`) locks it again. Holding it froze the
/// window ("Not Responding") from 2.12 to 2.16. Electron does the same: mini mode is on before `setBounds`.
pub fn widget(window: &impl StripWindow, shell: &Shell, on: bool) {
    if on {
        if shell.widget.lock().unwrap().is_some() {
            return;
        }
        // a maximized window would keep its size: leave that state first, and remember it for the way back
        let (was_max, was_full) = (window.maximized(), window.fullscreen());
        if was_full {
            window.set_full(false);
        }
        if was_max {
            window.leave_maximized();
        }
        let (pos, size) = window.place();
        {
            let mut saved = shell.widget.lock().unwrap();
            if saved.is_some() {
                return;
            }
            *saved = Some((pos, size)); // before the resize: remember_bounds must not save the strip
        }
        *shell.widget_was.lock().unwrap() = (was_max, was_full);
        window.min_size(300.0, 120.0);
        let screen = window.screen();
        let sf = screen.map(|(sf, _)| sf).unwrap_or(1.0);
        let (w, h, m) = ((380.0 * sf) as i32, (150.0 * sf) as i32, (12.0 * sf) as i32);
        window.resize(PhysicalSize::new(w as u32, h as u32));
        if let Some((_, wa)) = screen {
            window.move_to(PhysicalPosition::new(wa.x + wa.width as i32 - w - m, wa.y + wa.height as i32 - h - m));
        }
        window.on_top(true);
    } else {
        leave_widget(window, shell, false);
    }
}

/// Back from the strip. `plain`: only the normal place and size, not maximized again (the caller decides: the
/// maximize button pressed while in mini mode).
pub fn leave_widget(window: &impl StripWindow, shell: &Shell, plain: bool) {
    let saved = shell.widget.lock().unwrap().take();
    let Some((pos, size)) = saved else { return };
    let (was_max, was_full) = std::mem::take(&mut *shell.widget_was.lock().unwrap());
    window.min_size(380.0, 260.0);
    window.resize(size);
    window.move_to(pos);
    if !plain && was_max {
        window.maximize();
    }
    if !plain && was_full {
        window.set_full(true);
    }
    window.on_top(shell.pin());
}

/// Automatic checks (like PLATYPUS_SNAPSHOT in Electron): after PLATYPUS_SNAPSHOT_DELAY ms run PLATYPUS_SNAPSHOT_JS in
/// the page, then print the window's state as one `[snapshot] {...}` line and, if PLATYPUS_SNAPSHOT is set, quit.
pub fn snapshot(app: &AppHandle) {
    let js = std::env::var("PLATYPUS_SNAPSHOT_JS").ok();
    let quit = std::env::var_os("PLATYPUS_SNAPSHOT").is_some();
    if js.is_none() && !quit {
        return;
    }
    let delay = std::env::var("PLATYPUS_SNAPSHOT_DELAY").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(8000);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(delay));
        let Some(win) = app.get_webview_window(LABEL) else { return };
        if let Some(js) = js {
            let _ = win.eval(js);
            std::thread::sleep(std::time::Duration::from_millis(2500));
        }
        let shell = app.state::<Shell>();
        let pos = win.outer_position().ok();
        let size = win.inner_size().ok();
        let state = serde_json::json!({
            "port": shell.port(),
            "attached": shell.engine.lock().unwrap().is_none(),
            "maximized": win.is_maximized().unwrap_or(false),
            "visible": win.is_visible().unwrap_or(false),
            "onTop": win.is_always_on_top().unwrap_or(false),
            "pin": shell.pin(),
            "widget": shell.widget.lock().unwrap().is_some(),
            "counts": *shell.counts.lock().unwrap(),
            "bounds": { "x": pos.map(|p| p.x), "y": pos.map(|p| p.y), "w": size.map(|s| s.width), "h": size.map(|s| s.height) },
        });
        println!("[snapshot] {state}");
        if quit {
            app.exit(0);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{battery_from, fit_bounds, Area, Bounds};

    const MAIN: Area = Area { x: 0, y: 0, width: 1920, height: 1040 };
    const RIGHT: Area = Area { x: 1920, y: 0, width: 2560, height: 1400 };

    #[test]
    fn a_position_on_a_connected_screen_is_kept() {
        let b = Bounds { x: 100, y: 80, width: 980, height: 620 };
        assert_eq!(fit_bounds(b, &[MAIN, RIGHT]), (980, 620, Some((100, 80))));
        let b2 = Bounds { x: 2200, y: 300, width: 980, height: 620 };
        assert_eq!(fit_bounds(b2, &[MAIN, MAIN, RIGHT]), (980, 620, Some((2200, 300))));
    }

    #[test]
    fn a_screen_that_is_gone_drops_the_position() {
        // it was on the right screen, which is not connected any more
        let b = Bounds { x: 2200, y: 300, width: 980, height: 620 };
        assert_eq!(fit_bounds(b, &[MAIN]), (980, 620, None));
        // only a few pixels of the title bar inside: not enough to grab it
        let edge = Bounds { x: 1850, y: 10, width: 980, height: 620 };
        assert_eq!(fit_bounds(edge, &[MAIN]).2, None);
        let top = Bounds { x: 100, y: -630, width: 980, height: 620 };
        assert_eq!(fit_bounds(top, &[MAIN]).2, None);
    }

    #[test]
    fn the_size_never_exceeds_the_main_screen() {
        let b = Bounds { x: 0, y: 0, width: 3000, height: 2000 };
        assert_eq!(fit_bounds(b, &[MAIN]), (1920, 1040, Some((0, 0))));
    }

    mod mini {
        use super::super::{leave_widget, widget, Area, Shell, StripWindow};
        use std::cell::{Cell, RefCell};
        use tauri::{PhysicalPosition, PhysicalSize};

        type Place = (PhysicalPosition<i32>, PhysicalSize<u32>);
        const NORMAL: Place = (PhysicalPosition { x: 100, y: 80 }, PhysicalSize { width: 980, height: 620 });
        const MAXIMIZED: Place = (PhysicalPosition { x: -8, y: -8 }, PhysicalSize { width: 2576, height: 1556 });
        const FULL: Place = (PhysicalPosition { x: 0, y: 0 }, PhysicalSize { width: 2560, height: 1600 });
        /// 2560x1600 at 125%, taskbar at the bottom
        const SCREEN: (f64, Area) = (1.25, Area { x: 0, y: 0, width: 2560, height: 1540 });

        /// A window that, like the real one, fires Moved/Resized on the calling thread at every change, and whose
        /// handler does what `remember_bounds` does: lock `shell.widget`, save the place unless in mini mode.
        struct FakeWindow<'a> {
            shell: &'a Shell,
            place: Cell<Place>,
            max: Cell<bool>,
            full: Cell<bool>,
            /// where the window goes back to when it leaves the maximized state (the system keeps it)
            normal: Cell<Place>,
            top: Cell<bool>,
            saved: RefCell<Vec<Place>>,
        }
        impl<'a> FakeWindow<'a> {
            fn new(shell: &'a Shell) -> Self {
                FakeWindow {
                    shell,
                    place: Cell::new(NORMAL),
                    max: Cell::new(false),
                    full: Cell::new(false),
                    normal: Cell::new(NORMAL),
                    top: Cell::new(true),
                    saved: RefCell::new(vec![]),
                }
            }
            fn changed(&self) {
                let lock = self.shell.widget.try_lock();
                assert!(lock.is_ok(), "the window changed while shell.widget was locked: remember_bounds would wait for ever");
                if lock.unwrap().is_none() && !self.max.get() && !self.full.get() {
                    self.saved.borrow_mut().push(self.place.get());
                }
            }
        }
        impl StripWindow for FakeWindow<'_> {
            fn maximized(&self) -> bool {
                self.max.get()
            }
            fn leave_maximized(&self) {
                self.max.set(false);
                self.place.set(self.normal.get());
                self.changed();
            }
            fn maximize(&self) {
                self.normal.set(self.place.get());
                self.max.set(true);
                self.place.set(MAXIMIZED);
                self.changed();
            }
            fn fullscreen(&self) -> bool {
                self.full.get()
            }
            fn set_full(&self, on: bool) {
                if on {
                    self.normal.set(self.place.get());
                }
                self.full.set(on);
                self.place.set(if on { FULL } else { self.normal.get() });
                self.changed();
            }
            fn place(&self) -> Place {
                self.place.get()
            }
            fn screen(&self) -> Option<(f64, Area)> {
                Some(SCREEN)
            }
            fn min_size(&self, _w: f64, _h: f64) {
                self.changed(); // a bigger minimum grows the window at once
            }
            fn resize(&self, s: PhysicalSize<u32>) {
                self.place.set((self.place.get().0, s));
                self.changed();
            }
            fn move_to(&self, p: PhysicalPosition<i32>) {
                self.place.set((p, self.place.get().1));
                self.changed();
            }
            fn on_top(&self, on: bool) {
                self.top.set(on);
            }
        }

        fn shell() -> Shell {
            Shell::new(std::env::temp_dir().join("platypus-tauri-test-no-such-folder"))
        }
        fn in_mini(s: &Shell) -> bool {
            s.widget.lock().unwrap().is_some()
        }

        #[test]
        fn mini_mode_goes_to_the_corner_and_back_without_holding_the_lock() {
            let s = shell();
            let w = FakeWindow::new(&s);
            widget(&w, &s, true);
            assert!(in_mini(&s));
            // 380x150 logical with a 12 px margin, at 125%: 475x187, 15 px from the work area's corner
            assert_eq!(w.place.get(), (PhysicalPosition::new(2560 - 475 - 15, 1540 - 187 - 15), PhysicalSize::new(475, 187)));
            assert!(w.top.get());
            assert!(w.saved.borrow().is_empty(), "the strip is never saved as the window's place");
            widget(&w, &s, false);
            assert!(!in_mini(&s));
            assert_eq!(w.place.get(), NORMAL);
            assert_eq!(w.saved.borrow().last(), Some(&NORMAL));
            assert_eq!(w.top.get(), s.pin());
        }

        #[test]
        fn from_maximized_mini_mode_comes_back_maximized_over_the_normal_place() {
            let s = shell();
            let w = FakeWindow::new(&s);
            w.maximize();
            widget(&w, &s, true);
            assert!(!w.max.get(), "the strip is not a maximized window");
            assert_eq!(*s.widget.lock().unwrap(), Some(NORMAL));
            assert_eq!(w.place.get().1, PhysicalSize::new(475, 187));
            widget(&w, &s, false);
            assert!(w.max.get(), "back as it was before mini mode: maximized");
            assert_eq!(w.place.get(), MAXIMIZED);
            assert_eq!(w.normal.get(), NORMAL, "un-maximizing later gives the old place and size");
            // (the real handler saves 400 ms after the last change: only the last place counts)
            assert_eq!(w.saved.borrow().last(), Some(&NORMAL), "neither the strip nor the maximized size is saved as the window's place");
            // a second round trip, now from a normal window: nothing of the first one is left
            w.leave_maximized();
            widget(&w, &s, true);
            widget(&w, &s, false);
            assert!(!w.max.get());
            assert_eq!(w.place.get(), NORMAL);
        }

        #[test]
        fn from_full_screen_mini_mode_comes_back_full_screen() {
            let s = shell();
            let w = FakeWindow::new(&s);
            w.set_full(true);
            widget(&w, &s, true);
            assert!(!w.full.get());
            assert_eq!(*s.widget.lock().unwrap(), Some(NORMAL));
            widget(&w, &s, false);
            assert!(w.full.get());
            assert_eq!(w.normal.get(), NORMAL);
        }

        #[test]
        fn the_maximize_button_in_mini_mode_goes_back_plain() {
            let s = shell();
            let w = FakeWindow::new(&s);
            w.maximize();
            widget(&w, &s, true);
            leave_widget(&w, &s, true); // toggle_maximize: it maximizes by itself afterwards
            assert!(!in_mini(&s) && !w.max.get());
            assert_eq!(w.place.get(), NORMAL);
            widget(&w, &s, true);
            widget(&w, &s, false);
            assert!(!w.max.get(), "the old maximized state is not remembered for the next round trip");
        }

        #[test]
        fn twenty_five_round_trips_do_not_move_the_window() {
            let s = shell();
            let w = FakeWindow::new(&s);
            for _ in 0..25 {
                widget(&w, &s, true);
                widget(&w, &s, false);
            }
            assert_eq!(w.place.get(), NORMAL);
            assert_eq!(w.saved.borrow().last(), Some(&NORMAL));
        }

        #[test]
        fn asking_twice_changes_nothing() {
            let s = shell();
            let w = FakeWindow::new(&s);
            widget(&w, &s, false); // not in mini mode: nothing to restore
            assert_eq!(w.place.get(), NORMAL);
            assert!(w.saved.borrow().is_empty());
            widget(&w, &s, true);
            let strip = w.place.get();
            widget(&w, &s, true);
            assert_eq!(w.place.get(), strip);
            assert_eq!(*s.widget.lock().unwrap(), Some(NORMAL), "the second call does not save the strip as the place to go back to");
        }
    }

    #[test]
    fn the_battery_state_from_system_power_status() {
        assert_eq!(battery_from(0, 2), Some(true)); // on battery, low
        assert_eq!(battery_from(1, 8), Some(false)); // on mains, charging
        assert_eq!(battery_from(255, 1), None); // mains unknown
        assert_eq!(battery_from(1, 128), Some(false)); // a desktop: no battery
        assert_eq!(battery_from(255, 128), Some(false));
        assert_eq!(battery_from(255, 255), None); // nothing known
        assert_eq!(battery_from(0, 255), Some(true));
    }
}
