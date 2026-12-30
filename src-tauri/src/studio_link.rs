// 最後更新：2026-12-30 16:55（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6；T3 Code）
// 修改摘要：新建。連接網頁版的上架工作台：主人在網頁上按的 AI 工作由這台電腦的訂閱做；按「上架」把這一集帶過去
//! 連接網頁版的上架工作台。
//!
//! 工作台自己沒有 AI。使用者在網頁上按了「產文案」，題目由這裡領回來，
//! 用這台電腦上已經登入的 Claude 或 ChatGPT 訂閱做完，再把答案送回去。
//!
//! - **預設關閉。** 使用者在設定貼上工作台給的連接碼才會動；沒連接就完全不連網路。
//! - **只有這裡主動連出去**，工作台連不進來。只跟連接時的那個網址說話，只走 https、不跟轉址。
//! - 工作台只會給「同一個人按的」工作；憑證放在系統的鑰匙圈，兩邊都能撤銷。
//! - **送來的東西一律當資料**：題目走 stdin 或暫存檔，種類、大小、圖片格式都先檢查。
//!   AI 在鎖住的狀態下跑（`CHAT_LOCKDOWN`／`codex::LOCKDOWN`）：不能跑指令、不能碰檔案，
//!   只有「找連結」能上網搜尋。
//! - 只用訂閱：環境裡的 API 金鑰一律不帶，不會默默變成按次計費。訂閱的登入資料不讀也不傳。
//! - 剪輯台在輸出、分析、錄音的時候不領新工作；AI 程式用低優先權跑。

use std::collections::{BTreeMap, VecDeque};
use std::future::Future;
use std::path::Path;
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine as _;
use parking_lot::Mutex;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::sync::Notify;
use tokio::task::JoinSet;

use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::{agent, codex, proc, store};

const CONFIG_FILE: &str = "studio-link.json";
/// 一次領工作的回應最多這麼大（封面的檢查圖是 base64 夾在裡面）。
const MAX_POLL: usize = 24 * 1024 * 1024;
const MAX_TEXT: usize = 2 * 1024 * 1024;
const MAX_SCHEMA: usize = 64 * 1024;
const MAX_IMAGES: usize = 4;
const MAX_IMAGE: usize = 12 * 1024 * 1024;
const MAX_ANSWER: usize = 900 * 1024;
/// 一天最多做幾件，免得工作台出狀況時把額度燒光。
const DAILY_CAP: usize = 60;
/// 工作台三分鐘沒聽到回報就會把工作收回去，所以手上有工作時要一直報到。
const BREATHER: Duration = Duration::from_secs(10);
/// 領到之後剛好開始輸出：先等，最多等這麼久。
const HOLD: Duration = Duration::from_secs(10 * 60);

// ------------------------------------------------------------------ 工作

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Lane {
    /// 寫文案、排封面、找連結：幾分鐘。
    Write,
    /// 人在畫面上等的：切標題。
    Quick,
}

impl Lane {
    fn timeout(self) -> Duration {
        Duration::from_secs(if self == Lane::Quick { 40 } else { 1500 })
    }
}

/// 只做認得的這幾種：（名稱, 走哪一條, 能不能上網搜尋）。
const PURPOSES: [(&str, Lane, bool); 6] = [
    ("generate", Lane::Write, false),
    ("regenerate", Lane::Write, false),
    ("cover_plan", Lane::Write, false),
    ("cover_check", Lane::Write, false),
    ("mention_links", Lane::Write, true),
    ("split_title", Lane::Quick, false),
];

#[derive(Deserialize, Clone)]
struct Image {
    mime: String,
    data: String,
}

#[derive(Deserialize, Clone)]
struct Task {
    key: String,
    lane: Lane,
    purpose: String,
    #[serde(default)]
    system: String,
    prompt: String,
    #[serde(default)]
    images: Vec<Image>,
    #[serde(default)]
    schema: Option<Value>,
    #[serde(default)]
    web: bool,
}

fn key_ok(k: &str) -> bool {
    (8..=64).contains(&k.len()) && k.bytes().all(|b| b.is_ascii_hexdigit())
}

fn image_ext(mime: &str) -> Option<&'static str> {
    match mime {
        "image/png" => Some("png"),
        "image/jpeg" => Some("jpg"),
        "image/webp" => Some("webp"),
        _ => None,
    }
}

impl Task {
    /// 不合規矩的不做。
    fn check(&self) -> bool {
        let known = PURPOSES.iter().any(|(p, lane, web)| *p == self.purpose && *lane == self.lane && (*web || !self.web));
        known
            && key_ok(&self.key)
            && !self.prompt.trim().is_empty()
            && self.prompt.len() + self.system.len() <= MAX_TEXT
            && self.images.len() <= MAX_IMAGES
            && self.images.iter().all(|i| image_ext(&i.mime).is_some() && i.data.len() <= MAX_IMAGE)
            && self.schema.as_ref().is_none_or(|s| s.is_object() && s.to_string().len() <= MAX_SCHEMA)
    }
}

#[derive(Serialize, Clone, Default, PartialEq, Debug)]
struct Usage {
    input: u64,
    output: u64,
}

#[derive(Clone, Debug, PartialEq)]
struct Answer {
    text: String,
    model: String,
    usage: Usage,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
enum FailKind {
    /// 額度用完：工作台會等恢復再派。
    Limit,
    Login,
    Failed,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
struct Fail {
    kind: FailKind,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    resets_at: Option<f64>,
}

impl Fail {
    fn new(kind: FailKind, message: impl Into<String>) -> Fail {
        Fail { kind, message: message.into(), resets_at: None }
    }
}

/// 訂閱額度用了多少（官方程式自己報的才有）。
#[derive(Serialize, Clone, Debug, PartialEq)]
struct Quota {
    label: &'static str,
    used: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    resets_at: Option<f64>,
}

/// 現在為什麼不能做。
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Problem {
    /// 沒安裝，或沒用訂閱登入。
    Login,
    /// 設定裡選的 AI 不是 Claude 或 ChatGPT 的訂閱。
    Engine,
    /// 剪輯台正在輸出、分析或錄音。
    Busy,
    /// 今天的件數到了。
    Cap,
}

#[derive(Clone, Debug, PartialEq, Default)]
struct Health {
    engine: &'static str,
    /// 方案名稱（pro、team…）；問不到是空的。不含帳號。
    account: String,
    problem: Option<Problem>,
}

// ------------------------------------------------------------------ 跟工作台說話

/// 連接碼：`https://工作台網址/…#一次性代碼`。
fn parse_link(link: &str) -> Option<(Url, String)> {
    let mut u = Url::parse(link.trim()).ok()?;
    let code = u.fragment()?.to_string();
    if !(8..=40).contains(&code.len()) || !code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return None;
    }
    u.set_fragment(None);
    Some((origin(&u)?, code))
}

/// 只留網站本身。只收 https；開發版可以連自己電腦上的測試站。
fn origin(u: &Url) -> Option<Url> {
    let local = cfg!(debug_assertions) && u.scheme() == "http" && matches!(u.host_str(), Some("127.0.0.1" | "localhost"));
    if !(u.scheme() == "https" || local) || u.host_str().is_none() || !u.username().is_empty() || u.password().is_some() {
        return None;
    }
    let mut o = u.clone();
    o.set_path("/");
    o.set_query(None);
    o.set_fragment(None);
    Some(o)
}

fn host_of(u: &Url) -> String {
    let h = u.host_str().unwrap_or_default();
    u.port().map_or_else(|| h.to_string(), |p| format!("{h}:{p}"))
}

#[derive(Debug, PartialEq)]
enum NetError {
    /// 工作台明講不認得這台電腦了。
    Revoked,
    /// 這個請求不收，再送一次也一樣。
    Refused(String),
    Offline,
}

struct Api {
    http: reqwest::Client,
    base: Url,
    token: String,
}

impl Api {
    fn new(base: Url, token: String) -> AppResult<Api> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(60))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(concat!("ai-podcast-cut/", env!("CARGO_PKG_VERSION")))
            .build()?;
        Ok(Api { http, base, token })
    }

    async fn post(&self, what: &str, body: &Value) -> Result<Value, NetError> {
        let url = self.base.join(&format!("api/connector/{what}")).map_err(|_| NetError::Offline)?;
        let mut req = self.http.post(url).json(body);
        if !self.token.is_empty() {
            req = req.bearer_auth(&self.token);
        }
        let mut res = req.send().await.map_err(|_| NetError::Offline)?;
        let status = res.status();
        let mut raw = Vec::new();
        while let Some(b) = res.chunk().await.map_err(|_| NetError::Offline)? {
            if raw.len() + b.len() > MAX_POLL {
                return Err(NetError::Refused("too big".into()));
            }
            raw.extend_from_slice(&b);
        }
        let v = serde_json::from_slice::<Value>(&raw).ok();
        if status.is_success() {
            return v.ok_or(NetError::Offline);
        }
        // 要是工作台自己說的才算：中間的防火牆擋一下也會回 401、403，不能因此就把連接丟掉
        let Some(said) = v.as_ref().and_then(|v| v.get("error")).and_then(|e| e.as_str()) else { return Err(NetError::Offline) };
        match status.as_u16() {
            401 | 403 => Err(NetError::Revoked),
            400 | 404 | 413 | 422 => Err(NetError::Refused(said.chars().take(120).collect())),
            _ => Err(NetError::Offline),
        }
    }
}

/// 主人按「上架」：把這一集交給工作台保管，回傳要打開的網址。工作台只給同一個人看。
async fn hand_over(api: &Api, episode: &Value) -> Result<String, NetError> {
    let said = api.post("handoff", episode).await?;
    // 編號會放進網址，只收單純的字元
    let id = said.get("id").and_then(|v| v.as_str()).filter(|s| (8..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'));
    let id = id.ok_or_else(|| NetError::Refused("工作台回的內容不對".into()))?;
    let mut url = api.base.clone();
    url.set_query(Some(&format!("from={id}")));
    Ok(url.into())
}

// ------------------------------------------------------------------ 待命

/// 設定畫面看到的樣子。
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    #[default]
    Off,
    Connecting,
    Online,
    Offline,
    /// 工作台那邊解除了，或憑證不見了：要重新連接。
    Revoked,
}

#[derive(Serialize, Clone, Default, Debug, PartialEq)]
pub struct View {
    pub host: Option<String>,
    pub phase: Phase,
    pub problem: Option<Problem>,
    /// 正在做的工作種類。
    pub working: Vec<String>,
}

/// 這台電腦能提供的事。抽出來，測試才不用真的 AI。
trait Desk: Send + Sync + 'static {
    /// 剪輯台自己正在忙。
    fn busy(&self) -> bool;
    fn health(&self) -> impl Future<Output = Health> + Send;
    fn quotas(&self) -> Vec<Quota>;
    fn answer(&self, task: Task) -> impl Future<Output = Result<Answer, Fail>> + Send;
}

/// 領工作、做、送回去，直到被中斷或被工作台解除。中斷 = 丟掉這個 future，做到一半的 AI 也跟著停。
async fn serve<D: Desk>(api: Arc<Api>, desk: Arc<D>, view: Arc<Mutex<View>>, breather: Duration) {
    let running: Arc<Mutex<BTreeMap<Lane, String>>> = Arc::default();
    let freed = Arc::new(Notify::new());
    let mut jobs = JoinSet::new();
    let mut taken: VecDeque<Instant> = VecDeque::new();
    let mut wait = Duration::from_secs(2);
    loop {
        while jobs.try_join_next().is_some() {}
        while taken.front().is_some_and(|t| t.elapsed() > Duration::from_secs(86_400)) {
            taken.pop_front();
        }
        let mut health = desk.health().await;
        if health.problem.is_none() {
            health.problem = if desk.busy() { Some(Problem::Busy) } else if taken.len() >= DAILY_CAP { Some(Problem::Cap) } else { None };
        }
        let (keys, lanes) = {
            let r = running.lock();
            let free: Vec<Lane> = [Lane::Write, Lane::Quick].into_iter().filter(|l| health.problem.is_none() && !r.contains_key(l)).collect();
            (r.values().cloned().collect::<Vec<_>>(), free)
        };
        view.lock().problem = health.problem;
        let body = json!({
            "status": { "ready": health.problem.is_none(), "problem": health.problem, "engine": health.engine, "account": health.account, "limits": desk.quotas() },
            "lanes": lanes,
            "running": keys,
        });
        match api.post("poll", &body).await {
            Ok(v) => {
                wait = Duration::from_secs(2);
                view.lock().phase = Phase::Online;
                for raw in v.get("tasks").and_then(|t| t.as_array()).cloned().unwrap_or_default() {
                    let key = raw.get("key").and_then(|k| k.as_str()).unwrap_or_default().to_string();
                    let task = serde_json::from_value::<Task>(raw).ok().filter(|t| t.check() && lanes.contains(&t.lane));
                    let Some(task) = task.filter(|t| !running.lock().contains_key(&t.lane)) else {
                        eprintln!("[studio-link] 收到不認得的工作，沒有做");
                        if key_ok(&key) {
                            let _ = api.post("result", &json!({ "key": key, "error": Fail::new(FailKind::Failed, "剪輯台不認得這種工作，請更新剪輯台") })).await;
                        }
                        continue;
                    };
                    taken.push_back(Instant::now());
                    running.lock().insert(task.lane, task.key.clone());
                    view.lock().working.push(task.purpose.clone());
                    jobs.spawn(work(api.clone(), desk.clone(), view.clone(), running.clone(), freed.clone(), task));
                }
                if lanes.is_empty() {
                    let _ = tokio::time::timeout(breather, freed.notified()).await;
                }
            }
            Err(NetError::Revoked) => {
                let host = view.lock().host.clone();
                *view.lock() = View { host, phase: Phase::Revoked, ..Default::default() };
                return;
            }
            Err(_) => {
                view.lock().phase = Phase::Offline;
                tokio::time::sleep(wait).await;
                wait = (wait * 2).min(Duration::from_secs(60));
            }
        }
    }
}

async fn work<D: Desk>(api: Arc<Api>, desk: Arc<D>, view: Arc<Mutex<View>>, running: Arc<Mutex<BTreeMap<Lane, String>>>, freed: Arc<Notify>, task: Task) {
    let (lane, purpose, key) = (task.lane, task.purpose.clone(), task.key.clone());
    if lane == Lane::Write {
        let since = Instant::now();
        while desk.busy() && since.elapsed() < HOLD {
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    }
    let body = match desk.answer(task).await {
        Ok(a) if a.text.len() <= MAX_ANSWER => json!({ "key": key, "text": a.text, "model": a.model.chars().take(60).collect::<String>(), "usage": a.usage }),
        Ok(_) => json!({ "key": key, "error": Fail::new(FailKind::Failed, "AI 回得太長") }),
        Err(f) => json!({ "key": key, "error": f }),
    };
    // 答案是花額度換來的：網路斷了就一直試到送達
    let mut wait = Duration::from_secs(2);
    while api.post("result", &body).await == Err(NetError::Offline) {
        tokio::time::sleep(wait).await;
        wait = (wait * 2).min(Duration::from_secs(60));
    }
    running.lock().remove(&lane);
    let mut v = view.lock();
    if let Some(i) = v.working.iter().position(|p| *p == purpose) {
        v.working.remove(i);
    }
    drop(v);
    freed.notify_one();
}

// ------------------------------------------------------------------ 用這台電腦的訂閱做

/// 只帶必要的環境變數：API 金鑰、改接別家服務的設定都不會傳進去。
/// 帳號資料夾要留著，不然會找不到使用者登入的那一個帳號。
const KEEP_ENV: [&str; 34] = [
    "HOME", "PATH", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy",
    "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "SYSTEMROOT", "SystemRoot", "COMSPEC", "PATHEXT", "HOMEDRIVE",
    "HOMEPATH", "USERNAME", "PROGRAMFILES", "ProgramData", "SystemDrive", "windir",
];

fn only_subscription(c: &mut Command) {
    c.env_clear();
    for k in KEEP_ENV {
        if let Some(v) = std::env::var_os(k) {
            c.env(k, v);
        }
    }
}

/// 讓出 CPU 給剪輯：Mac、Linux 用 nice，Windows 用低於標準的優先權。
fn low_priority(c: Command) -> Command {
    #[cfg(windows)]
    {
        const BELOW_NORMAL: u32 = 0x0000_4000;
        let mut c = c;
        c.creation_flags(proc::CREATE_NO_WINDOW | BELOW_NORMAL);
        c
    }
    #[cfg(not(windows))]
    {
        let mut n = proc::cmd("/usr/bin/nice");
        n.args(["-n", "10"]).arg(c.as_std().get_program()).args(c.as_std().get_args());
        n
    }
}

/// 做事的時候別讓 Mac 自己睡著；AI 程式一結束它就跟著結束。
fn keep_awake(pid: Option<u32>) {
    if let (true, Some(pid)) = (cfg!(target_os = "macos"), pid) {
        let _ = proc::cmd("/usr/bin/caffeinate").args(["-i", "-w", &pid.to_string()]).spawn();
    }
}

struct Ran {
    ok: bool,
    stdout: String,
    stderr: String,
}

async fn run(c: Command, dir: &Path, stdin: String, timeout: Duration) -> Result<Ran, Fail> {
    let mut c = low_priority(c);
    only_subscription(&mut c);
    c.current_dir(dir).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = c.spawn().map_err(|_| Fail::new(FailKind::Login, "AI 程式打不開"))?;
    keep_awake(child.id());
    if let Some(mut pipe) = child.stdin.take() {
        tokio::spawn(async move {
            let _ = pipe.write_all(stdin.as_bytes()).await;
            let _ = pipe.shutdown().await;
        });
    }
    match tokio::time::timeout(timeout, child.wait_with_output()).await {
        Ok(Ok(o)) => Ok(Ran { ok: o.status.success(), stdout: String::from_utf8_lossy(&o.stdout).into_owned(), stderr: String::from_utf8_lossy(&o.stderr).into_owned() }),
        Ok(Err(_)) => Err(Fail::new(FailKind::Failed, "AI 程式中斷了")),
        Err(_) => Err(Fail::new(FailKind::Failed, "AI 太久沒有回應")),
    }
}

fn json_lines(s: &str) -> Vec<Value> {
    s.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).filter(|v| v.is_object()).collect()
}

fn why(message: &str) -> Fail {
    let low = message.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| low.contains(w));
    if has(&["usage limit", "session limit", "weekly limit", "hit your limit", "limit reached"]) {
        return Fail::new(FailKind::Limit, "訂閱額度用完了");
    }
    if has(&["/login", "not logged in", "authentication", "unauthorized", "401"]) {
        return Fail::new(FailKind::Login, "官方程式的登入過期了");
    }
    if has(&["unexpected argument", "unknown option", "unknown feature flag"]) {
        return Fail::new(FailKind::Failed, "這台電腦的 AI 程式太舊，請更新");
    }
    Fail::new(FailKind::Failed, message.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(120).collect::<String>())
}

/// claude 的參數。鎖法用對話那一份（`CHAT_LOCKDOWN`），只有找連結時把「沒有工具」換成「只有網路搜尋」。
fn claude_args(task: &Task, model: &str, effort: &str) -> Vec<String> {
    let mut lock: Vec<String> = agent::CHAT_LOCKDOWN.iter().map(|s| s.to_string()).collect();
    if task.web {
        lock[1] = "WebSearch".into();
        lock.extend(["--allowedTools".into(), "WebSearch".into()]);
    }
    let mut a: Vec<String> = ["-p", "--output-format", "stream-json", "--input-format", "stream-json", "--verbose"].map(String::from).into();
    a.extend(lock);
    a.extend(["--no-session-persistence", "--permission-mode", "dontAsk", "--system-prompt-file", "system.txt"].map(String::from));
    if let Some(s) = &task.schema {
        a.extend(["--json-schema".into(), s.to_string()]);
    }
    if !model.trim().is_empty() {
        a.extend(["--model".into(), model.to_string()]);
    }
    if codex::EFFORTS.contains(&effort) {
        a.extend(["--effort".into(), effort.to_string()]);
    }
    a
}

fn claude_stdin(task: &Task) -> String {
    let mut content: Vec<Value> = task.images.iter().map(|i| json!({ "type": "image", "source": { "type": "base64", "media_type": i.mime, "data": i.data } })).collect();
    content.push(json!({ "type": "text", "text": task.prompt }));
    format!("{}\n", json!({ "type": "user", "message": { "role": "user", "content": content } }))
}

/// claude 的事件流 → 答案；順便記下額度用了多少。
fn claude_answer(ran: &Ran, quotas: &mut Vec<Quota>) -> Result<Answer, Fail> {
    let events = json_lines(&ran.stdout);
    let kind = |e: &Value| e.get("type").and_then(|t| t.as_str()).unwrap_or_default().to_string();
    let mut rejected = None;
    for e in &events {
        if kind(e) == "system" && e.get("apiKeySource").and_then(|k| k.as_str()).is_some_and(|k| k != "none") {
            return Err(Fail::new(FailKind::Login, "Claude 正在用 API 金鑰，不是訂閱"));
        }
        if let ("rate_limit_event", Some(info)) = (kind(e).as_str(), e.get("rate_limit_info")) {
            let now: Vec<Quota> = [("five_hour", "5 小時"), ("seven_day", "每週")]
                .into_iter()
                .filter_map(|(k, label)| {
                    let w = info.get("unifiedWindows")?.get(k)?;
                    Some(Quota { label, used: w.get("utilization")?.as_f64()?.clamp(0.0, 10.0), resets_at: w.get("resetsAt").and_then(|r| r.as_f64()) })
                })
                .collect();
            if !now.is_empty() {
                *quotas = now;
            }
            if info.get("status").and_then(|s| s.as_str()) == Some("rejected") {
                rejected = Some(info.get("resetsAt").and_then(|r| r.as_f64()));
            }
        }
    }
    let res = events.iter().rev().find(|e| kind(e) == "result");
    if let Some(r) = res.filter(|r| r.get("is_error").and_then(|b| b.as_bool()) != Some(true)) {
        let text = match r.get("structured_output") {
            Some(so) if !so.is_null() => so.to_string(),
            _ => r.get("result").and_then(|t| t.as_str()).unwrap_or_default().to_string(),
        };
        if !text.trim().is_empty() {
            let n = |k: &str| r.pointer(&format!("/usage/{k}")).and_then(|x| x.as_u64()).unwrap_or(0);
            let used = r.get("modelUsage").and_then(|m| m.as_object());
            let model = used.and_then(|m| m.iter().max_by_key(|(_, u)| u.get("outputTokens").and_then(|x| x.as_u64()).unwrap_or(0))).map(|(k, _)| k.clone());
            return Ok(Answer {
                text,
                model: model.unwrap_or_else(|| "Claude".into()),
                usage: Usage { input: n("input_tokens") + n("cache_creation_input_tokens") + n("cache_read_input_tokens"), output: n("output_tokens") },
            });
        }
    }
    if let Some(resets_at) = rejected {
        return Err(Fail { resets_at, ..Fail::new(FailKind::Limit, "訂閱額度用完了") });
    }
    Err(why(res.and_then(|r| r.get("result")).and_then(|t| t.as_str()).filter(|s| !s.is_empty()).unwrap_or(&ran.stderr)))
}

async fn ask_claude(task: &Task, dir: &Path, model: &str, effort: &str, quotas: &Mutex<Vec<Quota>>) -> Result<Answer, Fail> {
    let bin = agent::resolve_claude_bin().await.ok_or_else(|| Fail::new(FailKind::Login, "這台電腦還沒安裝 Claude Code"))?;
    // 舊的 npm 安裝在 Windows 上要經過 cmd /C，外面來的內容不能放進那種命令列
    if bin.through_shell() {
        return Err(Fail::new(FailKind::Failed, "這台電腦的 Claude Code 太舊，請更新"));
    }
    let system = if task.system.trim().is_empty() { "只回答問題。" } else { &task.system };
    tokio::fs::write(dir.join("system.txt"), system).await.map_err(|_| Fail::new(FailKind::Failed, "暫存檔寫不進去"))?;
    let mut c = agent::make_cmd(&bin);
    c.args(claude_args(task, model, effort));
    let ran = run(c, dir, claude_stdin(task), task.lane.timeout()).await?;
    let mut q = quotas.lock().clone();
    let r = claude_answer(&ran, &mut q);
    *quotas.lock() = q;
    r
}

/// ChatGPT 要求每一層物件都寫明「不能有其他欄位」。
fn strict(v: &Value) -> Value {
    match v {
        Value::Array(a) => Value::Array(a.iter().map(strict).collect()),
        Value::Object(o) => {
            let mut out: serde_json::Map<String, Value> = o.iter().map(|(k, v)| (k.clone(), strict(v))).collect();
            if o.get("type").and_then(|t| t.as_str()) == Some("object") {
                out.insert("additionalProperties".into(), Value::Bool(false));
            }
            Value::Object(out)
        }
        _ => v.clone(),
    }
}

fn codex_answer(ran: &Ran, last: &str, model: &str) -> Result<Answer, Fail> {
    let events = json_lines(&ran.stdout);
    // 鎖住了就不該有這兩種；真的出現代表這一版的鎖法失效，答案不收
    let touched = events.iter().any(|e| matches!(e.pointer("/item/type").and_then(|t| t.as_str()), Some("command_execution" | "file_change")));
    if touched {
        return Err(Fail::new(FailKind::Failed, "ChatGPT 想動這台電腦，已經擋下來"));
    }
    if ran.ok && !last.trim().is_empty() {
        let n = |k: &str| events.iter().rev().find_map(|e| e.pointer(&format!("/usage/{k}")).and_then(|x| x.as_u64())).unwrap_or(0);
        let model = if model.trim().is_empty() { "ChatGPT" } else { model };
        return Ok(Answer { text: last.to_string(), model: model.to_string(), usage: Usage { input: n("input_tokens"), output: n("output_tokens") } });
    }
    Err(why(&codex::event_error(&ran.stdout).unwrap_or_else(|| ran.stderr.clone())))
}

async fn ask_codex(task: &Task, dir: &Path, model: &str, effort: &str) -> Result<Answer, Fail> {
    let bin = codex::resolve_codex_bin().await.ok_or_else(|| Fail::new(FailKind::Login, "這台電腦還沒安裝 Codex"))?;
    let disk = |_| Fail::new(FailKind::Failed, "暫存檔寫不進去");
    let (schema, out) = (dir.join("schema.json"), dir.join("answer.txt"));
    let shape = task.schema.as_ref().map_or_else(|| json!({ "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"], "additionalProperties": false }), strict);
    tokio::fs::write(&schema, shape.to_string()).await.map_err(disk)?;
    let mut c = codex::make_cmd(&bin);
    c.args(codex::exec_args(&schema, &out, Some(model), Some(effort))).args(codex::lockdown(task.web));
    for (n, i) in task.images.iter().enumerate() {
        let bytes = base64::engine::general_purpose::STANDARD.decode(&i.data).map_err(|_| Fail::new(FailKind::Failed, "圖片讀不出來"))?;
        let file = dir.join(format!("image{n}.{}", image_ext(&i.mime).unwrap_or("png")));
        tokio::fs::write(&file, bytes).await.map_err(disk)?;
        c.arg("--image").arg(file);
    }
    c.arg("-");
    let ran = run(c, dir, format!("{}\n\n{}", task.system, task.prompt), task.lane.timeout()).await?;
    let mut last = tokio::fs::read_to_string(&out).await.unwrap_or_default();
    if task.schema.is_none() {
        last = serde_json::from_str::<Value>(&last).ok().and_then(|v| v.get("text")?.as_str().map(String::from)).unwrap_or(last);
    }
    codex_answer(&ran, &last, model)
}

/// 確認是用訂閱登入，不是 API 金鑰。回方案名稱。
fn claude_plan(auth_status: &str) -> Option<String> {
    let v: Value = serde_json::from_str(auth_status.trim()).ok()?;
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or_default().to_string();
    (v.get("loggedIn")?.as_bool()? && s("authMethod") == "claude.ai").then(|| s("subscriptionType")).filter(|p| !p.is_empty())
}

struct ThisMac {
    app: AppHandle,
    quotas: Mutex<Vec<Quota>>,
    /// 問登入狀態要開一次官方程式，問過先記著。
    checked: Mutex<Option<(String, Instant, Health)>>,
}

impl ThisMac {
    fn choice(&self) -> (String, String, String) {
        let state = self.app.state::<AppState>();
        let s = state.settings.read();
        if s.agent_backend == "codex" {
            ("codex".into(), s.codex_model.clone(), s.codex_effort.clone())
        } else {
            (if s.agent_backend.is_empty() { "claude".into() } else { s.agent_backend.clone() }, s.claude_model.clone(), s.claude_effort.clone())
        }
    }

    async fn look(backend: &str) -> Health {
        let mut h = Health { problem: Some(Problem::Login), ..Default::default() };
        match backend {
            "claude" => {
                h.engine = "Claude";
                let Some(bin) = agent::resolve_claude_bin().await else { return h };
                let mut c = agent::make_cmd(&bin);
                only_subscription(&mut c);
                c.args(["auth", "status"]);
                if let Some(plan) = proc::probe(c).await.and_then(|(_, out)| claude_plan(&out)) {
                    h.account = plan;
                    h.problem = None;
                }
            }
            "codex" => {
                h.engine = "ChatGPT";
                let Some(bin) = codex::resolve_codex_bin().await else { return h };
                let mut c = codex::make_cmd(&bin);
                only_subscription(&mut c);
                c.args(["login", "status"]).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
                // 這一句有的版本寫在 stderr
                if let Ok(Ok(o)) = tokio::time::timeout(Duration::from_secs(10), c.output()).await {
                    let said = [o.stdout, o.stderr].concat();
                    h.problem = (!String::from_utf8_lossy(&said).contains("ChatGPT")).then_some(Problem::Login);
                }
            }
            _ => h.problem = Some(Problem::Engine),
        }
        h
    }
}

impl Desk for ThisMac {
    fn busy(&self) -> bool {
        let state = self.app.state::<AppState>();
        // 還有人拿著旗標才算在跑：萬一哪個工作忘了收，不能從此都不做事
        let working = state.cancel_flags.lock().values().any(|f| Arc::strong_count(f) > 1);
        working || !state.record_jobs.lock().is_empty()
    }

    async fn health(&self) -> Health {
        let (backend, _, _) = self.choice();
        if let Some((b, at, h)) = self.checked.lock().as_ref() {
            let keep = Duration::from_secs(if h.problem.is_some() { 30 } else { 900 });
            if *b == backend && at.elapsed() < keep {
                return h.clone();
            }
        }
        let h = ThisMac::look(&backend).await;
        *self.checked.lock() = Some((backend, Instant::now(), h.clone()));
        h
    }

    fn quotas(&self) -> Vec<Quota> {
        if self.choice().0 == "claude" { self.quotas.lock().clone() } else { Vec::new() }
    }

    async fn answer(&self, task: Task) -> Result<Answer, Fail> {
        let (backend, model, effort) = self.choice();
        // 人在畫面上等的那種不用想太久
        let effort = if task.lane == Lane::Quick { "low".to_string() } else { effort };
        let dir = Scratch::new().map_err(|_| Fail::new(FailKind::Failed, "暫存資料夾開不了"))?;
        let r = match backend.as_str() {
            "claude" => ask_claude(&task, &dir.0, &model, &effort, &self.quotas).await,
            "codex" => ask_codex(&task, &dir.0, &model, &effort).await,
            _ => Err(Fail::new(FailKind::Login, "設定裡選的 AI 不是訂閱")),
        };
        if matches!(&r, Err(f) if f.kind == FailKind::Login) {
            *self.checked.lock() = None;
        }
        r
    }
}

/// 一件工作自己的暫存資料夾。中斷時 future 會直接被丟掉，所以靠 Drop 收，題目不留在電腦上。
struct Scratch(std::path::PathBuf);

impl Scratch {
    fn new() -> std::io::Result<Scratch> {
        let dir = std::env::temp_dir().join(format!("aicut-studio-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir)?;
        Ok(Scratch(dir))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

// ------------------------------------------------------------------ 開、關、看

/// 存在設定資料夾的部分。憑證不在這裡，在鑰匙圈。
#[derive(Serialize, Deserialize, Default, Clone)]
struct Saved {
    #[serde(default)]
    url: String,
    /// 鑰匙圈裡的名字：試用版和平常用的各有一份，不會互相蓋掉。
    #[serde(default)]
    id: String,
}

fn account(id: &str) -> String {
    format!("studio-link-{id}")
}

/// 鑰匙圈可能要等使用者按允許，不能卡住別的事。
async fn keychain<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> AppResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| AppError::Storage(e.to_string()))
}

#[derive(Default)]
pub struct Link {
    view: Arc<Mutex<View>>,
    task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    api: Mutex<Option<Arc<Api>>>,
}

impl Link {
    fn stop(&self) {
        if let Some(t) = self.task.lock().take() {
            t.abort();
        }
        *self.api.lock() = None;
    }

    fn begin(&self, app: &AppHandle, base: Url, token: String) -> AppResult<()> {
        self.stop();
        *self.view.lock() = View { host: Some(host_of(&base)), phase: Phase::Connecting, ..Default::default() };
        let api = Arc::new(Api::new(base, token)?);
        *self.api.lock() = Some(api.clone());
        let desk = Arc::new(ThisMac { app: app.clone(), quotas: Mutex::default(), checked: Mutex::default() });
        *self.task.lock() = Some(tauri::async_runtime::spawn(serve(api, desk, self.view.clone(), BREATHER)));
        Ok(())
    }
}

/// 剪輯台打開時呼叫：以前連接過就接回去。沒連接過什麼都不做，也不連網路。
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let saved: Saved = store::read_json(&app, CONFIG_FILE).await.unwrap_or_default();
        let Some(base) = Url::parse(&saved.url).ok().and_then(|u| origin(&u)) else { return };
        let link = app.state::<Link>();
        // 鑰匙圈可能要等一下；畫面先知道有連接，按「上架」才不會開錯地方
        *link.view.lock() = View { host: Some(host_of(&base)), phase: Phase::Connecting, ..Default::default() };
        let id = saved.id.clone();
        match keychain(move || store::kc_get(&account(&id))).await {
            Ok(Some(token)) => {
                let _ = link.begin(&app, base, token);
            }
            _ => *link.view.lock() = View { host: Some(host_of(&base)), phase: Phase::Revoked, ..Default::default() },
        }
    });
}

#[tauri::command]
pub fn studio_link_status(link: State<'_, Link>) -> View {
    link.view.lock().clone()
}

/// 貼上工作台給的連接碼。同一個人只留一台電腦：新的連上，舊的那台就失效。
#[tauri::command]
pub async fn studio_link_connect(app: AppHandle, link: State<'_, Link>, code: String) -> AppResult<View> {
    let (base, code) = parse_link(&code).ok_or_else(|| AppError::Invalid("這不是工作台的連接碼".into()))?;
    let api = Api::new(base.clone(), String::new())?;
    let name = proc::probe(proc::cmd("hostname")).await.map(|(_, n)| n).unwrap_or_default();
    let name: String = name.trim().trim_end_matches(".local").chars().filter(|c| !c.is_control()).take(60).collect();
    let said = api.post("pair", &json!({ "code": code, "name": name })).await.map_err(|e| match e {
        NetError::Offline => AppError::Agent("連不上工作台，檢查一下網路".into()),
        _ => AppError::Agent("連接碼不對或過期了，到網頁重新產生".into()),
    })?;
    let token = said.get("token").and_then(|t| t.as_str()).filter(|t| t.starts_with("ec_") && t.len() <= 200).map(String::from);
    let token = token.ok_or_else(|| AppError::Agent("工作台回的內容不對".into()))?;

    link.stop();
    let old: Saved = store::read_json(&app, CONFIG_FILE).await.unwrap_or_default();
    let id = if old.id.is_empty() { uuid::Uuid::new_v4().to_string() } else { old.id };
    let (acct, secret) = (account(&id), token.clone());
    keychain(move || store::kc_set(&acct, &secret)).await??;
    store::write_json(&app, CONFIG_FILE, &Saved { url: base.to_string(), id }).await?;
    link.begin(&app, base, token)?;
    Ok(link.view.lock().clone())
}

/// 只有使用者按「上架」才會呼叫。內容由畫面組好，這裡只送到連接著的那個網址。
#[tauri::command]
pub async fn studio_link_handoff(link: State<'_, Link>, episode: Value) -> AppResult<String> {
    let api = link.api.lock().clone().ok_or_else(|| AppError::Invalid("還沒連接工作台".into()))?;
    hand_over(&api, &episode).await.map_err(|e| {
        AppError::Agent(match e {
            NetError::Offline => "連不上工作台，檢查一下網路".into(),
            NetError::Revoked => "工作台那邊解除了連接，到設定重新連接".into(),
            NetError::Refused(said) => said,
        })
    })
}

/// 中斷：做到一半的也停，憑證丟掉，順便跟工作台說一聲（說不到也算中斷了）。
#[tauri::command]
pub async fn studio_link_disconnect(app: AppHandle, link: State<'_, Link>) -> AppResult<View> {
    link.stop();
    *link.view.lock() = View::default();
    let saved: Saved = store::read_json(&app, CONFIG_FILE).await.unwrap_or_default();
    store::write_json(&app, CONFIG_FILE, &Saved::default()).await?;
    if !saved.id.is_empty() {
        let acct = account(&saved.id);
        let token = keychain(move || {
            let t = store::kc_get(&acct);
            let _ = store::kc_set(&acct, "");
            t
        })
        .await?;
        if let (Some(token), Some(base)) = (token, Url::parse(&saved.url).ok().and_then(|u| origin(&u))) {
            let api = Api::new(base, token)?;
            let _ = tokio::time::timeout(Duration::from_secs(5), api.post("unpair", &json!({}))).await;
        }
    }
    Ok(View::default())
}

#[cfg(test)]
#[path = "studio_link_tests.rs"]
mod tests;
