// 最後更新：2026-12-29 20:30（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：試用版跟平常用的開在同一個瀏覽器時，登入記號不再互相蓋掉

//! 瀏覽器版：同一個後端，介面改在使用者自己的瀏覽器裡開（`http://localhost:5480`）。
//!
//! 檔案不上傳。伺服器只綁 loopback，前端照樣拿本機路徑呼叫指令，跟桌面版走同一批 `#[tauri::command]`：
//! 這裡把 HTTP 請求包成 `InvokeRequest` 交給一個空白的隱藏 webview，參數解析、State、
//! 二進位回應與錯誤格式都由 Tauri 處理，不需要再維護一份指令表。
//!
//! 這個伺服器能讀寫使用者的檔案，所以每個請求都要過 `guard`：Host 必須是本機（擋 DNS rebinding）、
//! 不接受別的網站或別的 port 發來的請求、要有 `/` 發的 cookie。
use std::collections::{HashMap, VecDeque};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime};

use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Path as UrlPath, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode, Uri};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use axum::Router;
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody};
use tauri::webview::InvokeRequest;
use tauri::{AppHandle, Listener, Manager};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::sync::{mpsc, oneshot};

use crate::web_focus::{plan, Browser, Facts, Plan, Trigger};

pub const DEFAULT_PORT: u16 = 5480;
/// 預設 port 被別的程式占走時往後找幾個。
const PORT_TRIES: u16 = 10;
const COOKIE: &str = "aicut";
const PING_BODY: &str = "aicut-web";
/// 超過這個時間還沒做完的指令先回 202，結果之後再拿。
/// 瀏覽器對同一個網址只有大約 6 條連線，長指令一直占著的話播放會卡住。
const INLINE_WAIT: Duration = Duration::from_secs(2);
/// 音檔一次最多回這麼多：播放器會自己接著要下一段，連線不會被一個 1 GB 的檔占住。
const MAX_CHUNK: u64 = 4 * 1024 * 1024;
const MAX_BODY: usize = 128 * 1024 * 1024;
const MAX_BACKLOG: usize = 4000;
/// 切到前面之後等一下再決定：點 Dock 圖示會緊接著來一個「再開一次」，那一頁說它失去焦點也要一點時間。
const SETTLE: Duration = Duration::from_millis(180);
/// 剛帶過去又來一次（Dock 點一下就是兩個通知）就不重做。
const BROUGHT_NEAR: Duration = Duration::from_millis(700);
/// 程式剛開時等還開著的那一頁接回來：它每秒重連一次。
const RECONNECT_WAIT: Duration = Duration::from_millis(1600);
/// 設定資料夾裡的小檔：上次用哪個瀏覽器、要不要「切過來就帶回那一頁」。
const BROWSER_FILE: &str = "web-browser";
const NO_FOLLOW_FILE: &str = "web-no-follow";

/// 要轉給瀏覽器的事件。`mcp-tool-call` 只能有一個分頁接到，否則同一個工具會做兩次。
const EVENTS: [&str; 8] = [
    "stems-progress",
    "media-progress",
    "render-progress",
    "render-done",
    "claude-stream",
    "local-asr",
    "local-separate",
    "mcp-tool-call",
];

pub fn enabled() -> bool {
    // 發給夥伴的版本在編譯時就定成瀏覽器版，不用靠啟動參數或環境變數
    option_env!("AICUT_WEB_DEFAULT") == Some("1") || std::env::args().any(|a| a == "--web") || std::env::var("AICUT_WEB").is_ok_and(|v| v == "1")
}

fn base_port() -> u16 {
    std::env::var("AICUT_WEB_PORT").ok().and_then(|v| v.parse().ok()).unwrap_or(DEFAULT_PORT)
}

fn page_url(port: u16) -> String {
    format!("http://localhost:{port}/")
}

/// 已經有一份在跑就把它的網頁打開，回 true（這一份直接結束）。
pub fn handoff() -> bool {
    let base = base_port();
    for port in base..base.saturating_add(PORT_TRIES) {
        if ping(port) {
            // 交給開著的那一份：它知道那一頁在哪個瀏覽器，也才有控制瀏覽器的權限
            if !poke(port) {
                open_page(port);
            }
            return true;
        }
    }
    false
}

fn ping(port: u16) -> bool {
    use std::io::{Read, Write};
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut s) = std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(200)) else { return false };
    let _ = s.set_read_timeout(Some(Duration::from_millis(800)));
    if write!(s, "GET /api/ping HTTP/1.1\r\nHost: localhost:{port}\r\nConnection: close\r\n\r\n").is_err() {
        return false;
    }
    let mut buf = Vec::new();
    let _ = s.take(4096).read_to_end(&mut buf);
    String::from_utf8_lossy(&buf).ends_with(PING_BODY)
}

/// 請開著的那一份把那一頁叫到前面。舊版沒有這條路，回 false。
fn poke(port: u16) -> bool {
    use std::io::{Read, Write};
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut s) = std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(200)) else { return false };
    let _ = s.set_read_timeout(Some(Duration::from_millis(800)));
    if write!(s, "POST /api/focus HTTP/1.1\r\nHost: localhost:{port}\r\n{FOCUS_HEADER}: 1\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").is_err() {
        return false;
    }
    let mut buf = Vec::new();
    let _ = s.take(4096).read_to_end(&mut buf);
    let text = String::from_utf8_lossy(&buf);
    text.starts_with("HTTP/1.1 200") && text.ends_with(PING_BODY)
}

/// 試用環境：不碰使用者的瀏覽器，只在記錄裡寫本來會做什麼。
fn no_open() -> bool {
    std::env::var_os("AICUT_WEB_NO_OPEN").is_some()
}

pub fn open_page(port: u16) {
    if no_open() {
        return;
    }
    crate::proc::open_url(&page_url(port));
}

static WEB: OnceLock<Shared> = OnceLock::new();

/// 把人帶回那一頁（要不要、怎麼帶，看 `web_focus::plan`）。瀏覽器版還沒開始服務時什麼都不做。
pub fn focus(trigger: Trigger) {
    let Some(web) = WEB.get().cloned() else { return };
    let panel_open = crate::web_dialog::panel_open();
    tauri::async_runtime::spawn(async move { web.attend(trigger, panel_open).await });
}

/// 獨立視窗的網址記號：介面靠它知道自己在哪一種視窗（src/web/window.ts）。
const WINDOW_QUERY: &str = "?window";

/// 介面回報的瀏覽器 → bundle id。只認得能用 `--app` 開獨立視窗的這幾個。
fn app_browser(id: &str) -> Option<&'static str> {
    Some(match id {
        "edge" => "com.microsoft.edgemac",
        "chrome" => "com.google.Chrome",
        "brave" => "com.brave.Browser",
        _ => return None,
    })
}

/// Windows 上同樣那幾個瀏覽器的程式名（`start` 找得到）。
fn win_browser(id: &str) -> Option<&'static str> {
    Some(match id {
        "edge" => "msedge",
        "chrome" => "chrome",
        "brave" => "brave",
        _ => return None,
    })
}

/// 在同一個瀏覽器裡換成獨立視窗（沒有分頁列與網址列）或一般分頁。
async fn switch_window(v: &Value, port: u16) -> bool {
    let id = v.get("browser").and_then(Value::as_str).unwrap_or_default();
    let as_app = v.get("app").and_then(Value::as_bool) == Some(true);
    let url = page_url(port);
    if cfg!(windows) {
        let Some(exe) = win_browser(id) else { return false };
        let mut start = crate::proc::cmd("cmd");
        start.args(["/C", "start", "", exe]).arg(if as_app { format!("--app={url}{WINDOW_QUERY}") } else { url });
        return start.status().await.is_ok_and(|s| s.success());
    }
    if !cfg!(target_os = "macos") {
        return false;
    }
    let Some(bundle) = app_browser(id) else { return false };
    let mut open = crate::proc::cmd("open");
    if as_app {
        // 瀏覽器已經開著時，參數要靠 -n 才送得進去；它會轉給原本那一個，不會多開一份
        open.args(["-n", "-b", bundle, "--args", &format!("--app={url}{WINDOW_QUERY}")]);
    } else {
        open.args(["-b", bundle, &url]);
    }
    open.status().await.is_ok_and(|s| s.success())
}

/// 隱藏視窗只是 IPC 的入口，不能載入真正的介面 —— 那樣它會變成第二個前端。
pub fn prepare<R: tauri::Runtime>(ctx: &mut tauri::Context<R>) {
    if let Some(w) = ctx.config_mut().app.windows.get_mut(0) {
        w.url = tauri::WebviewUrl::External("about:blank".parse().expect("static url"));
        w.visible = false;
    }
}

/// 桌面版的隱藏視窗沒有內容，macOS 會把這個程序當成閒置而降速（App Nap）。
#[cfg(target_os = "macos")]
fn keep_awake() {
    use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
    let token = NSProcessInfo::processInfo()
        .beginActivityWithOptions_reason(NSActivityOptions::UserInitiatedAllowingIdleSystemSleep, &NSString::from_str("serving the editor"));
    std::mem::forget(token);
}

enum Slot {
    Pending,
    Ready(Response),
}

/// 目前正在用的分頁。最新打開的那一個算數，舊的會被告知。
#[derive(Default)]
struct Hub {
    client: Option<String>,
    tx: Option<mpsc::UnboundedSender<String>>,
    backlog: VecDeque<String>,
    results: HashMap<String, Slot>,
    /// 那一頁的網址（不含 #）。同一個網站可能開著好幾頁，要回的是這一頁。
    page: Option<String>,
    /// 那一頁什麼時候失去焦點；還有焦點就是 None。
    left: Option<Instant>,
}

impl Hub {
    fn push(&mut self, event: &str, payload: &str) {
        let msg = format!("{{\"event\":{},\"payload\":{payload}}}", Value::from(event));
        let msg = match &self.tx {
            Some(tx) => match tx.send(msg) {
                Ok(()) => return,
                Err(e) => e.0,
            },
            None => msg,
        };
        // 斷線的空檔先留著：同一個分頁接回來時補送，`render-done` 才不會漏掉
        self.tx = None;
        if self.client.is_some() && self.backlog.len() < MAX_BACKLOG {
            self.backlog.push_back(msg);
        }
    }

    /// 接上一個分頁；回這條連線的事件來源。
    fn connect(&mut self, client: &str) -> mpsc::UnboundedReceiver<String> {
        if self.client.as_deref() != Some(client) {
            self.push("web-replaced", "null");
            self.client = Some(client.to_string());
            self.backlog.clear();
            self.results.clear();
            self.left = None;
        }
        let (tx, rx) = mpsc::unbounded_channel();
        for m in self.backlog.drain(..) {
            let _ = tx.send(m);
        }
        self.tx = Some(tx);
        rx
    }

    fn is_stale(&self, client: &str) -> bool {
        self.client.as_deref().is_some_and(|c| c != client)
    }

    /// 那一頁現在連著。分頁關掉、電腦睡著時連線會斷。
    fn alive(&self) -> bool {
        self.tx.as_ref().is_some_and(|t| !t.is_closed())
    }
}

struct Web {
    app: AppHandle,
    port: u16,
    secret: String,
    /// 介面檔案的資料夾；沒設就用打包在程式裡的那一份。設了之後改介面不用重編後端。
    dist: Option<PathBuf>,
    /// 這次啟動的編號：前端靠它知道後端重開過。
    boot: String,
    hub: Mutex<Hub>,
    /// 設定資料夾。
    config: PathBuf,
    started: Instant,
    /// 那一頁開在哪個瀏覽器。記在檔案裡：程式重開時那一頁還沒接回來，也要找得到它。
    browser: Mutex<Option<Browser>>,
    /// 上次點 Dock 圖示的時間。
    reopened: Mutex<Option<Instant>>,
    /// 一次只帶一趟；裡面是上一趟（什麼時候、那一趟能不能開新分頁）。
    brought: tokio::sync::Mutex<Option<(Instant, bool)>>,
}

impl Web {
    fn seen_in(&self, b: Option<Browser>) {
        let Some(b) = b else { return };
        if self.browser.lock().replace(b) != Some(b) {
            let _ = std::fs::write(self.config.join(BROWSER_FILE), b.name());
        }
    }

    async fn attend(&self, trigger: Trigger, panel_open: bool) {
        if trigger == Trigger::Reopen {
            *self.reopened.lock() = Some(Instant::now());
        }
        if trigger == Trigger::Activate {
            tokio::time::sleep(SETTLE).await;
        }
        let browser = *self.browser.lock();
        let (from_browser, earlier) = browser.map_or((false, None), crate::web_focus::earlier);
        let facts = Facts {
            trigger,
            follow: !self.config.join(NO_FOLLOW_FILE).exists(),
            panel_open,
            since_start: self.started.elapsed(),
            reopened: self.reopened.lock().map(|t| t.elapsed()),
            left_page: self.hub.lock().left.map(|t| t.elapsed()),
            from_browser,
            earlier_app: earlier.is_some(),
        };
        let plan = plan(&facts);
        eprintln!("[web] focus {trigger:?} → {plan:?}（瀏覽器 {}）", browser.map_or("?", Browser::name));
        match plan {
            Plan::Nothing => {}
            Plan::Bring { may_open } => self.bring(may_open, trigger == Trigger::Startup).await,
            Plan::PassOn => {
                if !self.pass_on(earlier).await {
                    self.bring(false, false).await;
                }
            }
        }
    }

    /// 放人去瀏覽器之前的那個程式。叫不動（它關了）回 false。
    async fn pass_on(&self, pid: Option<i32>) -> bool {
        let Some(pid) = pid else { return false };
        if no_open() {
            return true;
        }
        #[cfg(target_os = "macos")]
        {
            let (tx, rx) = oneshot::channel();
            let _ = self.app.run_on_main_thread(move || {
                let _ = tx.send(crate::web_focus::activate(pid));
            });
            rx.await.unwrap_or(false)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = pid;
            false
        }
    }

    /// 回到那一頁。瀏覽器裡找不到、而且 may_open，才開新的。
    async fn bring(&self, may_open: bool, startup: bool) {
        let mut last = self.brought.lock().await;
        if last.is_some_and(|(at, opened)| at.elapsed() < BROUGHT_NEAR && (opened || !may_open)) {
            return;
        }
        let (alive, live) = {
            let hub = self.hub.lock();
            (hub.alive(), hub.page.clone().unwrap_or_default())
        };
        let browser = *self.browser.lock();
        if no_open() {
            eprintln!("[web] bring：may_open={may_open} alive={alive} 那一頁={live:?}（試用環境，不動瀏覽器）");
            return;
        }
        #[cfg(target_os = "macos")]
        if let Some(b) = browser {
            use crate::web_focus::{find_tab, raise, Found};
            let mut blind = None;
            let mut found = false;
            for c in b.candidates() {
                match find_tab(*c, &live, &page_url(self.port)).await {
                    Found::Found => {
                        found = true;
                        break;
                    }
                    Found::Denied => blind = blind.or(Some(*c)),
                    Found::Missing | Found::Closed => {}
                }
            }
            if !found {
                match blind {
                    // 看得到瀏覽器裡面，確定沒有那一頁
                    None if may_open => open_page(self.port),
                    None => {}
                    // 看不到裡面：那一頁還連著就只把瀏覽器叫到前面；程式剛開的話先等它接回來
                    Some(c) => {
                        if alive || (startup && self.reconnected().await) || !may_open {
                            raise(c).await;
                        } else {
                            open_page(self.port);
                        }
                    }
                }
            }
            *last = Some((Instant::now(), may_open));
            return;
        }
        let _ = (alive, live, browser, startup);
        if may_open {
            open_page(self.port);
            *last = Some((Instant::now(), true));
        }
    }

    /// 等還開著的那一頁接回來；時間內沒有回 false。
    #[cfg(target_os = "macos")]
    async fn reconnected(&self) -> bool {
        let end = Instant::now() + RECONNECT_WAIT;
        while Instant::now() < end {
            if self.hub.lock().alive() {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        false
    }
}

type Shared = Arc<Web>;

/// 綁 port、開始服務、打開瀏覽器。回 port。
pub fn start(app: &AppHandle) -> std::io::Result<u16> {
    #[cfg(target_os = "macos")]
    keep_awake();
    let secret = load_secret(app)?;
    let config = crate::store::app_config_dir(app).map_err(|e| std::io::Error::other(e.to_string()))?;
    let browser = std::fs::read_to_string(config.join(BROWSER_FILE)).ok().and_then(|s| Browser::from_name(&s));
    tauri::async_runtime::block_on(async {
        let base = base_port();
        let mut bound = None;
        for port in base..base.saturating_add(PORT_TRIES) {
            if let Ok(v4) = tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
                bound = Some((port, v4));
                break;
            }
        }
        let (port, v4) = bound.ok_or_else(|| std::io::Error::new(std::io::ErrorKind::AddrInUse, "找不到可用的 port"))?;
        let web: Shared = Arc::new(Web {
            app: app.clone(),
            port,
            secret,
            dist: std::env::var_os("AICUT_WEB_DIST").map(PathBuf::from).filter(|d| d.join("index.html").is_file()),
            boot: uuid::Uuid::new_v4().to_string(),
            hub: Mutex::new(Hub::default()),
            config,
            started: Instant::now(),
            browser: Mutex::new(browser),
            reopened: Mutex::new(None),
            brought: tokio::sync::Mutex::new(None),
        });
        let _ = WEB.set(web.clone());
        for name in EVENTS {
            let w = web.clone();
            app.listen_any(name, move |ev| w.hub.lock().push(name, ev.payload()));
        }
        if let Some(dist) = web.dist.clone() {
            tauri::async_runtime::spawn(watch_dist(web.clone(), dist));
        }
        let router = router(web);
        // `localhost` 在有些瀏覽器先走 IPv6；綁不到就算了，瀏覽器會退回 IPv4
        if let Ok(v6) = tokio::net::TcpListener::bind(("::1", port)).await {
            serve(v6, router.clone());
        }
        serve(v4, router);
        Ok(port)
    })
}

fn serve(listener: tokio::net::TcpListener, router: Router) {
    tauri::async_runtime::spawn(async move {
        if let Err(e) = axum::serve(listener, router).await {
            eprintln!("[web] server stopped: {e}");
        }
    });
}

fn router(web: Shared) -> Router {
    Router::new()
        .route("/api/ping", get(|| async { PING_BODY }))
        .route("/api/events", get(events))
        .route("/api/focus", post(focus_route))
        .route("/api/invoke/{cmd}", post(invoke))
        .route("/api/result/{id}", get(result))
        .route("/file", get(file))
        .fallback(get(page))
        .layer(DefaultBodyLimit::max(MAX_BODY))
        .with_state(web)
}

/// cookie 的值存在設定資料夾：後端重開之後，還開著的分頁要接得回來。
fn load_secret(app: &AppHandle) -> std::io::Result<String> {
    let dir = crate::store::app_config_dir(app).map_err(|e| std::io::Error::other(e.to_string()))?;
    std::fs::create_dir_all(&dir)?;
    let path = dir.join("web-secret");
    if let Ok(s) = std::fs::read_to_string(&path) {
        let s = s.trim().to_string();
        if s.len() == 48 && s.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Ok(s);
        }
    }
    let s = crate::mcp::random_token();
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    use std::io::Write;
    opts.open(&path)?.write_all(s.as_bytes())?;
    Ok(s)
}

/// 介面重新產生之後通知分頁。要連續兩次看到同一個時間才算寫完。
async fn watch_dist(web: Shared, dist: PathBuf) {
    let index = dist.join("index.html");
    let stamp = |p: &Path| std::fs::metadata(p).and_then(|m| m.modified()).ok();
    let mut announced = stamp(&index);
    let mut last = announced;
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let now = stamp(&index);
        if now.is_some() && now != announced && now == last {
            announced = now;
            web.hub.lock().push("web-updated", "null");
        }
        last = now;
    }
}

// ---------------- 存取檢查 ----------------

fn host_ok(headers: &HeaderMap, port: u16) -> bool {
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
    host == format!("localhost:{port}") || host == format!("127.0.0.1:{port}")
}

/// cookie 不分連接埠：同一個瀏覽器同時開兩份（平常用的、試用的）會互相蓋掉，所以不是預設的埠就帶上號碼。
fn cookie_name(port: u16) -> String {
    if port == DEFAULT_PORT { COOKIE.into() } else { format!("{COOKIE}-{port}") }
}

fn cookie_ok(headers: &HeaderMap, port: u16, secret: &str) -> bool {
    let name = cookie_name(port);
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .any(|kv| kv.trim().strip_prefix(name.as_str()).and_then(|r| r.strip_prefix('=')) == Some(secret))
}

/// 除了網頁本身以外的每一個請求都要過。
fn guard(headers: &HeaderMap, port: u16, secret: &str) -> Result<(), StatusCode> {
    // localhost 的其他 port 在 cookie 眼中是同一個網站，所以要求 same-origin，不能只靠 SameSite
    let site_ok = headers.get("sec-fetch-site").is_none_or(|v| v == "same-origin");
    let origin_ok = headers.get(header::ORIGIN).is_none_or(|v| v == format!("http://localhost:{port}").as_str());
    if host_ok(headers, port) && site_ok && origin_ok && cookie_ok(headers, port, secret) {
        Ok(())
    } else {
        Err(StatusCode::FORBIDDEN)
    }
}

// ---------------- 指令 ----------------

fn json_response(status: StatusCode, body: String) -> Response {
    (status, [(header::CONTENT_TYPE, "application/json"), (header::CACHE_CONTROL, "no-store")], body).into_response()
}

fn error_response(message: &str) -> Response {
    json_response(StatusCode::UNPROCESSABLE_ENTITY, json!({ "kind": "io", "code": "ERR_WEB", "message": message }).to_string())
}

fn to_response(r: InvokeResponse) -> Response {
    match r {
        InvokeResponse::Ok(InvokeResponseBody::Json(s)) => json_response(StatusCode::OK, s),
        InvokeResponse::Ok(InvokeResponseBody::Raw(b)) => {
            (StatusCode::OK, [(header::CONTENT_TYPE, "application/octet-stream"), (header::CACHE_CONTROL, "no-store")], b).into_response()
        }
        InvokeResponse::Err(e) => json_response(StatusCode::UNPROCESSABLE_ENTITY, e.0.to_string()),
    }
}

/// 把一個指令交給 Tauri 原本的處理流程。
fn dispatch(app: &AppHandle, cmd: String, body: InvokeBody, headers: HeaderMap) -> oneshot::Receiver<Response> {
    let (tx, rx) = oneshot::channel();
    let app = app.clone();
    // 同步指令會直接在呼叫的執行緒上跑（有的會做磁碟動作），不要占住伺服器
    tauri::async_runtime::spawn_blocking(move || {
        let Some(w) = app.get_webview_window("main") else {
            let _ = tx.send(error_response("後端還沒準備好"));
            return;
        };
        let origin = if cfg!(any(windows, target_os = "android")) { "http://tauri.localhost" } else { "tauri://localhost" };
        let req = InvokeRequest {
            cmd,
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: origin.parse().expect("static url"),
            body,
            headers,
            invoke_key: app.invoke_key().to_string(),
        };
        let webview: &tauri::Webview = w.as_ref();
        webview.clone().on_message(req, Box::new(move |_, _, r, _, _| {
            let _ = tx.send(to_response(r));
        }));
    });
    rx
}

async fn invoke(State(web): State<Shared>, UrlPath(cmd): UrlPath<String>, headers: HeaderMap, body: Bytes) -> Response {
    if let Err(s) = guard(&headers, web.port, &web.secret) {
        return s.into_response();
    }
    // 這兩個標頭是自訂的，別的網站就算繞過上面的檢查也得先過 CORS 預檢（我們不回應）
    let text = |k: &str| headers.get(k).and_then(|v| v.to_str().ok()).map(str::to_string);
    let (Some(client), Some(id)) = (text("x-aicut-client"), text("x-aicut-id")) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    if web.hub.lock().is_stale(&client) {
        return StatusCode::CONFLICT.into_response();
    }
    let raw = headers.get(header::CONTENT_TYPE).is_some_and(|v| v == "application/octet-stream");
    let args = if raw {
        InvokeBody::Raw(body.to_vec())
    } else {
        match serde_json::from_slice(&body) {
            Ok(v) => InvokeBody::Json(v),
            Err(e) => return error_response(&format!("參數格式錯誤：{e}")),
        }
    };
    let mut rx = match cmd.as_str() {
        "plugin:dialog|open" | "plugin:dialog|save" => {
            let InvokeBody::Json(v) = args else { return StatusCode::BAD_REQUEST.into_response() };
            crate::web_dialog::show(&web.app, cmd.ends_with("save"), v.get("options").cloned().unwrap_or(Value::Null))
        }
        "web_locate" => {
            let InvokeBody::Json(v) = args else { return StatusCode::BAD_REQUEST.into_response() };
            let (tx, rx) = oneshot::channel();
            tauri::async_runtime::spawn(async move {
                let _ = tx.send(json_response(StatusCode::OK, Value::from(locate(&v).await).to_string()));
            });
            rx
        }
        // 那一頁有沒有焦點：從那一頁按 ⌘Tab 切過來的，要放人去再前一個程式
        "web_seen" => {
            let InvokeBody::Json(v) = args else { return StatusCode::BAD_REQUEST.into_response() };
            web.hub.lock().left = (v.get("focused").and_then(Value::as_bool) == Some(false)).then(Instant::now);
            return json_response(StatusCode::OK, "null".into());
        }
        "web_window" => {
            let InvokeBody::Json(v) = args else { return StatusCode::BAD_REQUEST.into_response() };
            return if switch_window(&v, web.port).await { json_response(StatusCode::OK, "null".into()) } else { error_response("打不開瀏覽器視窗") };
        }
        // 隱藏視窗不能被叫出來；其他外掛指令瀏覽器版用不到
        "show_main_window" => return StatusCode::FORBIDDEN.into_response(),
        c if c.starts_with("plugin:") => return StatusCode::FORBIDDEN.into_response(),
        _ => dispatch(&web.app, cmd, args, headers),
    };
    let lost = || error_response("指令沒有回應");
    match tokio::time::timeout(INLINE_WAIT, &mut rx).await {
        Ok(r) => r.unwrap_or_else(|_| lost()),
        Err(_) => {
            web.hub.lock().results.insert(id.clone(), Slot::Pending);
            tauri::async_runtime::spawn(async move {
                let r = rx.await.unwrap_or_else(|_| lost());
                let mut hub = web.hub.lock();
                // 分頁換人的時候清單已經清空：沒有人會來拿，不要留著
                if let Some(slot) = hub.results.get_mut(&id) {
                    *slot = Slot::Ready(r);
                    hub.push("web-result", &Value::from(id).to_string());
                }
            });
            StatusCode::ACCEPTED.into_response()
        }
    }
}

async fn result(State(web): State<Shared>, UrlPath(id): UrlPath<String>, headers: HeaderMap) -> Response {
    if let Err(s) = guard(&headers, web.port, &web.secret) {
        return s.into_response();
    }
    let mut hub = web.hub.lock();
    match hub.results.remove(&id) {
        Some(Slot::Ready(r)) => r,
        Some(Slot::Pending) => {
            hub.results.insert(id, Slot::Pending);
            StatusCode::ACCEPTED.into_response()
        }
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// 拖進瀏覽器的檔案只有檔名和大小、沒有路徑。用 Spotlight 找回本機的那一份，
/// 使用者就不必再選一次。找不到（或不是 macOS）回 None。
async fn locate(v: &Value) -> Option<String> {
    let name = v.get("name")?.as_str()?;
    let size = v.get("size")?.as_u64()?;
    let mtime = v.get("mtime").and_then(Value::as_u64).unwrap_or(0);
    let quoted = name.replace('\\', "\\\\").replace('"', "\\\"").replace('*', "\\*");
    let out = crate::proc::cmd("mdfind").arg(format!("kMDItemFSName == \"{quoted}\" && kMDItemFSSize == {size}")).output().await.ok()?;
    let ms = |m: &std::fs::Metadata| {
        m.modified().ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|p| std::fs::metadata(p).ok().filter(|m| m.is_file() && m.len() == size).map(|m| (ms(&m).abs_diff(mtime), p.to_string())))
        .min()
        .map(|(_, p)| p)
}

// ---------------- 事件 ----------------

#[derive(Deserialize)]
struct ClientQuery {
    client: String,
}

async fn events(State(web): State<Shared>, Query(q): Query<ClientQuery>, headers: HeaderMap) -> Response {
    if let Err(s) = guard(&headers, web.port, &web.secret) {
        return s.into_response();
    }
    let text = |k: header::HeaderName| headers.get(k).and_then(|v| v.to_str().ok());
    web.seen_in(text(header::USER_AGENT).and_then(Browser::from_ua));
    let page = text(header::REFERER).and_then(|r| page_of(r, web.port));
    let rx = {
        let mut hub = web.hub.lock();
        let rx = hub.connect(&q.client);
        hub.page = page;
        rx
    };
    let hello = json!({ "event": "web-hello", "payload": { "boot": web.boot } }).to_string();
    let stream = futures_util::stream::unfold((Some(hello), rx), |(first, mut rx)| async move {
        let msg = match first {
            Some(m) => m,
            None => rx.recv().await?,
        };
        Some((Ok::<_, std::convert::Infallible>(Event::default().data(msg)), (None, rx)))
    });
    Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15))).into_response()
}

/// 分頁自己的網址（去掉 #）。不是我們的網站就不記。
fn page_of(referer: &str, port: u16) -> Option<String> {
    let url = referer.split('#').next().unwrap_or("");
    url.starts_with(&page_url(port)).then(|| url.to_string())
}

/// 再開一次程式的那一份會打這裡（見 `poke`）。瀏覽器發的請求一定帶 sec-fetch-site 或 origin，
/// 自訂標頭跨網站又要先過預檢，所以網頁叫不動。
const FOCUS_HEADER: &str = "x-aicut-focus";

async fn focus_route(State(web): State<Shared>, headers: HeaderMap) -> Response {
    let from_page = headers.contains_key("sec-fetch-site") || headers.contains_key(header::ORIGIN);
    if !host_ok(&headers, web.port) || !headers.contains_key(FOCUS_HEADER) || from_page {
        return StatusCode::FORBIDDEN.into_response();
    }
    focus(Trigger::Reopen);
    PING_BODY.into_response()
}

// ---------------- 本機媒體 ----------------

/// 只給播放器與圖片用得到的類型；其他檔案即使過了 `guard` 也不給。
fn media_mime(path: &Path) -> Option<&'static str> {
    Some(match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "m4a" | "m4b" | "aac" => "audio/mp4",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "aif" | "aiff" => "audio/aiff",
        "wma" => "audio/x-ms-wma",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "webm" => "video/webm",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => return None,
    })
}

/// `Range: bytes=…` → 這次要回的區間（含頭含尾，最多 MAX_CHUNK）。沒有 Range 回 Ok(None)，超出檔案回 Err。
fn parse_range(h: Option<&str>, len: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some(spec) = h.and_then(|v| v.strip_prefix("bytes=")) else { return Ok(None) };
    // 播放器只會要一段；多段的請求照規範可以當作沒有 Range
    if spec.contains(',') {
        return Ok(None);
    }
    let (a, b) = spec.split_once('-').ok_or(())?;
    let (start, end) = match (a.trim(), b.trim()) {
        ("", n) => (len.saturating_sub(n.parse().map_err(|_| ())?), len.saturating_sub(1)),
        (a, "") => (a.parse().map_err(|_| ())?, len.saturating_sub(1)),
        (a, b) => (a.parse().map_err(|_| ())?, b.parse::<u64>().map_err(|_| ())?.min(len.saturating_sub(1))),
    };
    if start >= len || start > end {
        return Err(());
    }
    Ok(Some((start, end.min(start + MAX_CHUNK - 1))))
}

#[derive(Deserialize)]
struct FileQuery {
    path: String,
}

async fn file(State(web): State<Shared>, Query(q): Query<FileQuery>, headers: HeaderMap) -> Response {
    if let Err(s) = guard(&headers, web.port, &web.secret) {
        return s.into_response();
    }
    let path = PathBuf::from(&q.path);
    let Some(mime) = media_mime(&path) else { return StatusCode::FORBIDDEN.into_response() };
    let Ok(mut f) = tokio::fs::File::open(&path).await else { return StatusCode::NOT_FOUND.into_response() };
    let len = match f.metadata().await {
        Ok(m) if m.is_file() => m.len(),
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let base = [(header::CONTENT_TYPE, mime), (header::ACCEPT_RANGES, "bytes"), (header::CACHE_CONTROL, "no-store")];
    match parse_range(headers.get(header::RANGE).and_then(|v| v.to_str().ok()), len) {
        Err(()) => (StatusCode::RANGE_NOT_SATISFIABLE, [(header::CONTENT_RANGE, format!("bytes */{len}"))]).into_response(),
        Ok(None) => (base, [(header::CONTENT_LENGTH, len.to_string())], Body::from_stream(tokio_util::io::ReaderStream::new(f))).into_response(),
        Ok(Some((a, b))) => {
            let mut buf = Vec::with_capacity((b - a + 1) as usize);
            if f.seek(std::io::SeekFrom::Start(a)).await.is_err() || f.take(b - a + 1).read_to_end(&mut buf).await.is_err() || buf.is_empty() {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
            let end = a + buf.len() as u64 - 1;
            (StatusCode::PARTIAL_CONTENT, base, [(header::CONTENT_RANGE, format!("bytes {a}-{end}/{len}"))], buf).into_response()
        }
    }
}

// ---------------- 介面檔案 ----------------

fn page_mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript",
        "wasm" => "application/wasm",
        "css" => "text/css",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

async fn page(State(web): State<Shared>, uri: Uri, headers: HeaderMap) -> Response {
    if !host_ok(&headers, web.port) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let rel = uri.path().trim_start_matches('/');
    let rel = if rel.is_empty() { "index.html" } else { rel };
    if rel == "index.html" {
        // 介面設定存在瀏覽器裡、依網址分開；統一用 localhost 才不會看到兩份
        if headers.get(header::HOST).is_some_and(|v| v.to_str().unwrap_or("").starts_with("127.")) {
            return Redirect::temporary(&page_url(web.port)).into_response();
        }
    }
    if !Path::new(rel).components().all(|c| matches!(c, Component::Normal(_))) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let bytes = match &web.dist {
        Some(d) => tokio::fs::read(d.join(rel)).await.ok(),
        None => web.app.asset_resolver().get(rel.to_string()).map(|a| a.bytes),
    };
    let Some(bytes) = bytes else { return StatusCode::NOT_FOUND.into_response() };
    if rel == "index.html" {
        return index(&web, &String::from_utf8_lossy(&bytes));
    }
    // assets/ 的檔名帶內容雜湊，可以一直快取
    let cache = if rel.starts_with("assets/") { "private, max-age=31536000, immutable" } else { "no-cache" };
    ([(header::CONTENT_TYPE, page_mime(rel)), (header::CACHE_CONTROL, cache), (header::X_CONTENT_TYPE_OPTIONS, "nosniff")], bytes).into_response()
}

fn index(web: &Web, html: &str) -> Response {
    let nonce = crate::mcp::random_token();
    let html = html.replace("<script>", &format!("<script nonce=\"{nonce}\">"));
    // 跟 tauri.conf.json 的 csp 同一套限制，少了 Tauri 專用的協定
    let csp = format!(
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'nonce-{nonce}'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; \
         img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    );
    let cookie = format!("{}={}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000", cookie_name(web.port), web.secret);
    let mut r = ([(header::CONTENT_TYPE, "text/html; charset=utf-8"), (header::CACHE_CONTROL, "no-store")], html).into_response();
    for (k, v) in [(header::CONTENT_SECURITY_POLICY, csp), (header::SET_COOKIE, cookie)] {
        if let Ok(v) = HeaderValue::from_str(&v) {
            r.headers_mut().insert(k, v);
        }
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(list: &[(&'static str, &str)]) -> HeaderMap {
        let mut m = HeaderMap::new();
        for (k, v) in list {
            m.insert(*k, HeaderValue::from_str(v).unwrap());
        }
        m
    }

    #[test]
    fn guard_accepts_only_our_own_page() {
        let ok = [("host", "localhost:5480"), ("cookie", "other=1; aicut=s3cret")];
        assert!(guard(&h(&ok), 5480, "s3cret").is_ok());
        let with = |extra: (&'static str, &'static str)| {
            let mut m = h(&ok);
            m.insert(extra.0, HeaderValue::from_static(extra.1));
            guard(&m, 5480, "s3cret").is_ok()
        };
        assert!(with(("sec-fetch-site", "same-origin")));
        assert!(!with(("sec-fetch-site", "same-site")), "localhost 的別的 port");
        assert!(!with(("sec-fetch-site", "cross-site")));
        assert!(!with(("origin", "http://localhost:3000")));
        assert!(!with(("origin", "null")));
        assert!(!with(("host", "evil.example:5480")), "DNS rebinding");
        assert!(!with(("host", "localhost:5481")));
        assert!(!with(("cookie", "aicut=wrong")));
        assert!(!with(("cookie", "xaicut=s3cret")));
        assert!(guard(&h(&[("host", "localhost:5480")]), 5480, "s3cret").is_err());
        // 同一個瀏覽器另外開著試用版：兩個記號都在，各認各的
        let two = "aicut=s3cret; aicut-5490=trial";
        assert!(guard(&h(&[("host", "localhost:5480"), ("cookie", two)]), 5480, "s3cret").is_ok());
        assert!(guard(&h(&[("host", "localhost:5490"), ("cookie", two)]), 5490, "trial").is_ok());
        assert!(guard(&h(&[("host", "localhost:5490"), ("cookie", two)]), 5490, "s3cret").is_err());
    }

    #[test]
    fn ranges() {
        assert_eq!(parse_range(None, 100), Ok(None));
        assert_eq!(parse_range(Some("bytes=0-9"), 100), Ok(Some((0, 9))));
        assert_eq!(parse_range(Some("bytes=90-"), 100), Ok(Some((90, 99))));
        assert_eq!(parse_range(Some("bytes=90-500"), 100), Ok(Some((90, 99))));
        assert_eq!(parse_range(Some("bytes=-10"), 100), Ok(Some((90, 99))));
        assert_eq!(parse_range(Some("bytes=100-"), 100), Err(()));
        assert_eq!(parse_range(Some("bytes=9-3"), 100), Err(()));
        assert_eq!(parse_range(Some("bytes=x-"), 100), Err(()));
        assert_eq!(parse_range(Some("bytes=0-"), 0), Err(()));
        assert_eq!(parse_range(Some("bytes=5-"), 1 << 40), Ok(Some((5, 5 + MAX_CHUNK - 1))));
    }

    #[test]
    fn only_known_browsers_are_opened() {
        assert_eq!(app_browser("edge"), Some("com.microsoft.edgemac"));
        for id in ["", "safari", "com.apple.Terminal", "-a"] {
            assert_eq!(app_browser(id), None, "{id}");
        }
    }

    #[test]
    fn the_page_url_is_remembered_without_its_fragment() {
        assert_eq!(page_of("http://localhost:5480/", 5480).as_deref(), Some("http://localhost:5480/"));
        assert_eq!(page_of("http://localhost:5480/?publish#top", 5480).as_deref(), Some("http://localhost:5480/?publish"));
        assert_eq!(page_of("http://localhost:5481/", 5480), None);
        assert_eq!(page_of("https://example.com/", 5480), None);
    }

    #[test]
    fn a_closed_tab_is_not_alive_and_a_new_tab_starts_focused() {
        let mut hub = Hub::default();
        assert!(!hub.alive());
        let a = hub.connect("a");
        assert!(hub.alive());
        hub.left = Some(Instant::now());
        drop(a);
        assert!(!hub.alive(), "連線斷了");
        let _b = hub.connect("b");
        assert!(hub.alive() && hub.left.is_none());
    }

    #[test]
    fn only_media_is_served() {
        assert_eq!(media_mime(Path::new("/a/節目 01.WAV")), Some("audio/wav"));
        for p in ["/a/.ssh/id_rsa", "/a/x.json", "/a/x.html", "/a/x.svg", "/a/wav"] {
            assert_eq!(media_mime(Path::new(p)), None, "{p}");
        }
    }

    #[test]
    fn newest_tab_wins_and_gaps_are_replayed() {
        let mut hub = Hub::default();
        let mut a = hub.connect("a");
        hub.push("render-progress", "1");
        assert_eq!(a.try_recv().unwrap(), r#"{"event":"render-progress","payload":1}"#);
        drop(a);
        hub.push("render-done", "2");
        let mut a = hub.connect("a");
        assert_eq!(a.try_recv().unwrap(), r#"{"event":"render-done","payload":2}"#);
        hub.results.insert("r".into(), Slot::Pending);
        let mut b = hub.connect("b");
        assert!(a.try_recv().unwrap().contains("web-replaced"));
        assert!(hub.is_stale("a") && !hub.is_stale("b") && hub.results.is_empty());
        hub.push("mcp-tool-call", "3");
        assert!(b.try_recv().is_ok() && a.try_recv().is_err());
    }
}
