// 最後更新：2026-12-29 18:03（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：上傳時附上是誰、哪台電腦傳的（全組共用一把金鑰）；檔名帶上傳的人
//! 剪輯經驗上傳。去哪個 repo 寫在 `team/source.json` 的 `notes`（`帳號/repo`），
//! 或是編譯時就寫好的 `AICUT_TEAM_NOTES`（發給夥伴的版本用）；都沒有就沒有這個功能。
//!
//! 裡面有被剪掉的話，所以每次傳之前都先問 GitHub 這個 repo 是不是私人的，不是就不傳。
//! 主機寫死 api.github.com、不跟轉址：帶著金鑰的連線不能被帶去別的地方。
//!
//! 全組共用一把金鑰，GitHub 上看到的都是同一個帳號，所以是誰、哪台電腦傳的要自己寫進去。
//! 只新增檔案：不帶 `sha`，GitHub 遇到已經有的檔名會拒絕，不會蓋掉。
//!
//! 金鑰只在鑰匙圈。頁面拿不到它，只知道「有沒有」；有沒有是看旁邊的記號檔，不去讀鑰匙圈：
//! macOS 對沒有正式簽章的程式，每換一版第一次讀鑰匙圈都會跳出來要密碼，只有真的要傳的時候才該跳。

use std::path::Path;
use std::time::Duration;

use base64::Engine;
use reqwest::{Method, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::error::{AppError, AppResult};

const API: &str = "https://api.github.com";
const KC_ACCOUNT: &str = "team-notes-token";
const SOURCE_FILE: &str = "source.json";
const MARK_FILE: &str = "notes-key.json";
const GUIDE_FILE: &str = "guide.md";
/// 守則在 repo 裡的位置。
const GUIDE_PATH: &str = "剪輯守則.md";
const BUILT_IN: Option<&str> = option_env!("AICUT_TEAM_NOTES");
/// 一集幾百刀大約幾百 KB。
const MAX_NOTES: usize = 8 * 1024 * 1024;
const MAX_GUIDE: usize = 64 * 1024;

#[derive(Deserialize, Default)]
struct Source {
    #[serde(default)]
    notes: String,
}

/// 記號檔：金鑰什麼時候存的、哪一版程式讀過它。沒有金鑰本身。
#[derive(Serialize, Deserialize, Default)]
struct Mark {
    #[serde(default)]
    build: String,
}

#[derive(Serialize)]
pub struct Status {
    pub repo: Option<String>,
    pub has_token: bool,
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Ok,
    /// 這台電腦沒有設定要傳去哪。
    NoRepo,
    NoToken,
    /// 金鑰打錯、過期或被撤掉。
    BadToken,
    /// 金鑰是真的，但不能寫這個 repo（或 repo 名字不對）。
    NoAccess,
    /// repo 是公開的：不傳。
    Public,
    Offline,
    Failed,
}

/// `帳號/repo`，各自只有 GitHub 准的字。
fn repo_ok(s: &str) -> bool {
    let part = |p: &str| !p.is_empty() && p.len() <= 100 && p != "." && p != ".." && p.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b));
    matches!(s.split_once('/'), Some((a, b)) if part(a) && part(b))
}

async fn repo(dir: &Path) -> Option<String> {
    let own = tokio::fs::read(dir.join(SOURCE_FILE)).await.ok().and_then(|b| serde_json::from_slice::<Source>(&b).ok()).unwrap_or_default().notes;
    let own = own.trim();
    let pick = if own.is_empty() { BUILT_IN.unwrap_or("").trim() } else { own };
    repo_ok(pick).then(|| pick.to_string())
}

/// 貼上來的金鑰：去掉頭尾空白，中間不能有空白或怪字（會變成壞掉的標頭）。
fn token_ok(s: &str) -> Option<&str> {
    let t = s.trim();
    (t.len() >= 20 && t.len() <= 400 && t.bytes().all(|b| b.is_ascii_graphic())).then_some(t)
}

/// 這一版執行檔的記號：換版之後第一次讀鑰匙圈會跳出來問。
fn build_id() -> String {
    std::env::current_exe()
        .and_then(std::fs::metadata)
        .map(|m| format!("{}:{}", m.len(), m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis())))
        .unwrap_or_default()
}

async fn read_mark(dir: &Path) -> Option<Mark> {
    serde_json::from_slice(&tokio::fs::read(dir.join(MARK_FILE)).await.ok()?).ok()
}

async fn write_mark(dir: &Path) {
    let _ = crate::store::write_json_in(dir, MARK_FILE, &Mark { build: build_id() }).await;
}

/// 開發版可以從環境變數給假的金鑰與假的伺服器，測試時不碰鑰匙圈；正式版沒有這條路。
#[cfg(debug_assertions)]
fn dev(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}
#[cfg(not(debug_assertions))]
fn dev(_: &str) -> Option<String> {
    None
}

fn base() -> String {
    dev("AICUT_DEV_GITHUB").unwrap_or_else(|| API.to_string())
}

/// 讀鑰匙圈會等使用者按對話框，不能卡住別的指令。
async fn token() -> Option<String> {
    if let Some(t) = dev("AICUT_DEV_NOTES_TOKEN") {
        return Some(t);
    }
    tokio::task::spawn_blocking(|| crate::store::kc_get(KC_ACCOUNT)).await.ok().flatten()
}

async fn save_token(t: String) -> AppResult<()> {
    if dev("AICUT_DEV_NOTES_TOKEN").is_some() {
        return Ok(());
    }
    tokio::task::spawn_blocking(move || crate::store::kc_set(KC_ACCOUNT, &t)).await.map_err(|e| AppError::Storage(e.to_string()))?
}

struct Hub {
    http: reqwest::Client,
    base: Url,
    repo: String,
    token: String,
}

impl Hub {
    fn new(base: &str, repo: &str, token: &str) -> Option<Hub> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(60))
            .redirect(reqwest::redirect::Policy::none())
            // GitHub 不收沒有 User-Agent 的連線
            .user_agent(concat!("ai-podcast-cut/", env!("CARGO_PKG_VERSION")))
            .build()
            .ok()?;
        Some(Hub { http, base: Url::parse(base).ok()?, repo: repo.to_string(), token: token.to_string() })
    }

    fn call(&self, method: Method, path: &[&str], accept: &str) -> Option<reqwest::RequestBuilder> {
        let mut url = self.base.clone();
        let (owner, name) = self.repo.split_once('/')?;
        // push 會把中文和特殊字元編碼好，斜線也不會變成多一層
        url.path_segments_mut().ok()?.pop_if_empty().extend(["repos", owner, name]).extend(path);
        Some(self.http.request(method, url).bearer_auth(&self.token).header("Accept", accept).header("X-GitHub-Api-Version", "2022-11-28"))
    }

    /// 金鑰能不能看到這個 repo，以及它是不是私人的。
    async fn check(&self) -> Outcome {
        let Some(req) = self.call(Method::GET, &[], "application/vnd.github+json") else { return Outcome::Failed };
        let Ok(res) = req.send().await else { return Outcome::Offline };
        if !res.status().is_success() {
            return verdict(res.status());
        }
        match res.json::<Value>().await {
            Ok(v) if v["private"] == Value::Bool(true) => Outcome::Ok,
            Ok(v) if v["private"] == Value::Bool(false) => Outcome::Public,
            _ => Outcome::Failed,
        }
    }

    async fn put(&self, path: &[&str], message: &str, bytes: &[u8]) -> Outcome {
        let mut segments = vec!["contents"];
        segments.extend(path);
        let body = json!({ "message": message, "content": base64::engine::general_purpose::STANDARD.encode(bytes) });
        // 兩個人同時傳會撞在一起（409），等一下再送一次就好
        for wait in [1500, 0] {
            let Some(req) = self.call(Method::PUT, &segments, "application/vnd.github+json") else { return Outcome::Failed };
            let Ok(res) = req.json(&body).send().await else { return Outcome::Offline };
            if res.status() == StatusCode::CONFLICT && wait > 0 {
                tokio::time::sleep(Duration::from_millis(wait)).await;
                continue;
            }
            return if res.status().is_success() { Outcome::Ok } else { verdict(res.status()) };
        }
        Outcome::Failed
    }

    async fn guide(&self) -> Option<String> {
        let mut res = self.call(Method::GET, &["contents", GUIDE_PATH], "application/vnd.github.raw+json")?.send().await.ok()?;
        if !res.status().is_success() {
            return None;
        }
        let mut out = Vec::new();
        while let Some(b) = res.chunk().await.ok()? {
            if out.len() + b.len() > MAX_GUIDE {
                return None;
            }
            out.extend_from_slice(&b);
        }
        String::from_utf8(out).ok().filter(|s| !s.trim().is_empty())
    }
}

fn verdict(s: StatusCode) -> Outcome {
    match s.as_u16() {
        401 => Outcome::BadToken,
        // 私人 repo 看不到的時候 GitHub 回 404，不說「有這個 repo 但你不能看」
        403 | 404 => Outcome::NoAccess,
        _ => Outcome::Failed,
    }
}

/// 是誰、哪台電腦傳的。自己報的，不是驗過的身分。
#[derive(Serialize, Clone, Debug, PartialEq)]
struct Sender {
    /// 電腦帳號的全名；問不到就用登入名稱。
    user: String,
    login: String,
    computer: String,
    os: &'static str,
}

impl Sender {
    fn new(full: Option<String>, login: Option<String>, computer: Option<String>) -> Sender {
        let tidy = |s: Option<String>| {
            let s = s.unwrap_or_default();
            let s: String = s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
            s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect::<String>()
        };
        let or = |s: String, other: &str| if s.is_empty() { other.to_string() } else { s };
        let login = or(tidy(login), "不明");
        Sender { user: or(tidy(full), &login), computer: or(tidy(computer), "不明"), login, os: std::env::consts::OS }
    }

    /// 問不到不擋上傳。
    async fn here() -> Sender {
        let env = |k: &str| std::env::var(k).ok();
        if cfg!(windows) {
            return Sender::new(None, env("USERNAME"), env("COMPUTERNAME"));
        }
        let ask = |prog: &'static str, args: &'static [&'static str]| async move {
            let mut c = crate::proc::cmd(prog);
            c.args(args);
            crate::proc::probe(c).await.filter(|(ok, _)| *ok).map(|(_, s)| s).filter(|s| !s.trim().is_empty())
        };
        let mac = cfg!(target_os = "macos");
        let (full, login, name, host) = tokio::join!(
            async { if mac { ask("/usr/bin/id", &["-F"]).await } else { None } },
            ask("id", &["-un"]),
            async { if mac { ask("/usr/sbin/scutil", &["--get", "ComputerName"]).await } else { None } },
            ask("hostname", &[]),
        );
        Sender::new(full, login.or_else(|| env("USER")), name.or(host))
    }
}

/// 放在最前面，打開檔案第一眼就看得到。頁面自己帶的 `from` 不算數。
fn signed(text: &str, from: &Sender) -> Option<String> {
    let Value::Object(notes) = serde_json::from_str(text).ok()? else { return None };
    let mut out = serde_json::Map::new();
    out.insert("from".into(), serde_json::to_value(from).ok()?);
    out.extend(notes.into_iter().filter(|(k, _)| k != "from"));
    serde_json::to_string_pretty(&out).ok()
}

/// 集名當資料夾名字：拿掉會變成路徑的字，太長就截短。
fn folder(name: &str) -> String {
    let s: String = name.chars().map(|c| if c.is_control() || "/\\:*?\"<>|#%".contains(c) { ' ' } else { c }).collect();
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let s: String = s.trim_matches('.').trim().chars().take(60).collect();
    let s = s.trim_end().to_string();
    if s.is_empty() { "未命名".into() } else { s }
}

async fn pull_guide(dir: &Path, hub: &Hub) {
    let Some(text) = hub.guide().await else { return };
    let part = dir.join(format!("{GUIDE_FILE}.part"));
    if tokio::fs::write(&part, text.as_bytes()).await.is_ok() {
        let _ = tokio::fs::rename(&part, dir.join(GUIDE_FILE)).await;
    }
}

pub async fn status(dir: &Path) -> Status {
    Status { repo: repo(dir).await, has_token: read_mark(dir).await.is_some() }
}

/// 存金鑰之前先拿去問一次 GitHub，不對就不存：不要等到輸出完才發現。空的 = 拿掉。
pub async fn set_token(dir: &Path, raw: &str) -> AppResult<Outcome> {
    if raw.trim().is_empty() {
        save_token(String::new()).await?;
        let _ = tokio::fs::remove_file(dir.join(MARK_FILE)).await;
        return Ok(Outcome::NoToken);
    }
    let Some(repo) = repo(dir).await else { return Ok(Outcome::NoRepo) };
    let Some(t) = token_ok(raw) else { return Ok(Outcome::BadToken) };
    let Some(hub) = Hub::new(&base(), &repo, t) else { return Ok(Outcome::Failed) };
    let r = hub.check().await;
    if r == Outcome::Ok {
        save_token(t.to_string()).await?;
        write_mark(dir).await;
        pull_guide(dir, &hub).await;
    }
    Ok(r)
}

/// 傳一集。`name` 是集名，`text` 是整理好的 JSON。
pub async fn send(dir: &Path, name: &str, text: &str) -> AppResult<Outcome> {
    if text.len() > MAX_NOTES || !serde_json::from_str::<Value>(text).is_ok_and(|v| v.is_object()) {
        return Err(AppError::Invalid("剪輯經驗的內容不對".into()));
    }
    let from = Sender::here().await;
    let Some(repo) = repo(dir).await else { return Ok(Outcome::NoRepo) };
    let Some(t) = token().await else { return Ok(Outcome::NoToken) };
    write_mark(dir).await;
    let Some(hub) = Hub::new(&base(), &repo, &t) else { return Ok(Outcome::Failed) };
    let r = send_to(&hub, name, text, &from, &chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()).await;
    if r == Outcome::Ok {
        pull_guide(dir, &hub).await;
    }
    Ok(r)
}

async fn send_to(hub: &Hub, name: &str, text: &str, from: &Sender, stamp: &str) -> Outcome {
    let Some(text) = signed(text, from) else { return Outcome::Failed };
    match hub.check().await {
        Outcome::Ok => {}
        other => return other,
    }
    let episode = folder(name);
    // 時間在前面，照檔名排就是照時間排；帶上人和電腦，兩個人同一秒傳也不會撞名
    let file = format!("{stamp} {}.json", folder(&format!("{} {}", from.user, from.computer)));
    let message = format!("剪輯經驗：{episode}（{}，{}）", from.user, from.computer);
    hub.put(&["notes", &episode, &file], &message, text.as_bytes()).await
}

/// 剪輯守則：手上那一份。
pub async fn guide(dir: &Path) -> Option<String> {
    let path = dir.join(GUIDE_FILE);
    if tokio::fs::metadata(&path).await.ok()?.len() > MAX_GUIDE as u64 {
        return None;
    }
    tokio::fs::read_to_string(path).await.ok()
}

/// 打開頁面時去抓最新的守則。換版之後還沒讀過鑰匙圈的先不抓，免得一打開就跳出來要密碼；
/// 下次傳剪輯經驗時會順便抓。
pub async fn sync_guide(dir: &Path) -> Option<String> {
    let quiet = !cfg!(target_os = "macos") || read_mark(dir).await.is_some_and(|m| m.build == build_id());
    if quiet && read_mark(dir).await.is_some() {
        if let (Some(repo), Some(t)) = (repo(dir).await, token().await) {
            if let Some(hub) = Hub::new(&base(), &repo, &t) {
                pull_guide(dir, &hub).await;
            }
        }
    }
    guide(dir).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::State;
    use axum::http::{HeaderMap, Method as M, Uri};
    use std::sync::{Arc, Mutex};

    type Seen = Arc<Mutex<Vec<(String, String, HeaderMap, String)>>>;
    /// 照順序回的（狀態碼、內容）；用完就一直回最後一個。
    #[derive(Clone)]
    struct Fake {
        seen: Seen,
        says: Arc<Mutex<Vec<(u16, String)>>>,
    }

    async fn answer(State(f): State<Fake>, m: M, uri: Uri, h: HeaderMap, body: String) -> (axum::http::StatusCode, String) {
        f.seen.lock().unwrap().push((m.to_string(), uri.path().to_string(), h, body));
        let mut says = f.says.lock().unwrap();
        let (code, text) = if says.len() > 1 { says.remove(0) } else { says[0].clone() };
        (axum::http::StatusCode::from_u16(code).unwrap(), text)
    }

    async fn fake(says: &[(u16, &str)]) -> (String, Seen) {
        let seen: Seen = Default::default();
        let f = Fake { seen: seen.clone(), says: Arc::new(Mutex::new(says.iter().map(|(c, t)| (*c, t.to_string())).collect())) };
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, axum::Router::new().fallback(answer).with_state(f)).await.unwrap() });
        (base, seen)
    }

    const KEY: &str = "github_pat_made_up_for_tests_0123456789";
    fn who() -> Sender {
        Sender::new(Some("測試 小明\n".into()), Some("ming".into()), Some("小明的/筆電".into()))
    }
    const PRIVATE: (u16, &str) = (200, r#"{"private":true}"#);

    #[tokio::test]
    async fn 先確認是私人的才傳_標頭路徑內容都對() {
        let (base, seen) = fake(&[PRIVATE, (201, "{}")]).await;
        let hub = Hub::new(&base, "someone/show-notes", KEY).unwrap();
        assert_eq!(send_to(&hub, "EP1 測試/集名", r#"{"a":"字"}"#, &who(), "20260102-030405").await, Outcome::Ok);
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 2);
        assert_eq!((seen[0].0.as_str(), seen[0].1.as_str()), ("GET", "/repos/someone/show-notes"));
        let (m, path, h, body) = &seen[1];
        assert_eq!(m, "PUT");
        assert_eq!(path, "/repos/someone/show-notes/contents/notes/EP1%20%E6%B8%AC%E8%A9%A6%20%E9%9B%86%E5%90%8D/20260102-030405%20%E6%B8%AC%E8%A9%A6%20%E5%B0%8F%E6%98%8E%20%E5%B0%8F%E6%98%8E%E7%9A%84%20%E7%AD%86%E9%9B%BB.json");
        assert_eq!(h["authorization"], format!("Bearer {KEY}"));
        assert!(h["user-agent"].to_str().unwrap().starts_with("ai-podcast-cut/"));
        let v: Value = serde_json::from_str(body).unwrap();
        let raw = base64::engine::general_purpose::STANDARD.decode(v["content"].as_str().unwrap()).unwrap();
        let file: Value = serde_json::from_slice(&raw).unwrap();
        assert_eq!(file["a"], "字");
        assert_eq!((file["from"]["user"].as_str(), file["from"]["login"].as_str(), file["from"]["computer"].as_str()), (Some("測試 小明"), Some("ming"), Some("小明的/筆電")));
        assert_eq!(v["message"], "剪輯經驗：EP1 測試 集名（測試 小明，小明的/筆電）");
        // 沒有 sha：GitHub 只准新增，不會蓋掉已經有的
        assert!(v.get("sha").is_none());
    }

    #[tokio::test]
    async fn 公開的不傳() {
        let (base, seen) = fake(&[(200, r#"{"private":false}"#)]).await;
        let hub = Hub::new(&base, "a/b", KEY).unwrap();
        assert_eq!(send_to(&hub, "x", "{}", &who(), "s").await, Outcome::Public);
        assert_eq!(seen.lock().unwrap().len(), 1);
        // 看不出是不是私人的也不傳
        let (base, seen) = fake(&[(200, "{}")]).await;
        let hub = Hub::new(&base, "a/b", KEY).unwrap();
        assert_eq!(send_to(&hub, "x", "{}", &who(), "s").await, Outcome::Failed);
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn 各種不行分得出來() {
        for (code, want) in [(401, Outcome::BadToken), (404, Outcome::NoAccess), (403, Outcome::NoAccess), (500, Outcome::Failed), (302, Outcome::Failed)] {
            let (base, _) = fake(&[(code, "{}")]).await;
            assert_eq!(Hub::new(&base, "a/b", KEY).unwrap().check().await, want, "{code}");
        }
        // 看得到但只能讀的金鑰：要到真的寫才會被擋
        let (base, _) = fake(&[PRIVATE, (403, "{}")]).await;
        assert_eq!(send_to(&Hub::new(&base, "a/b", KEY).unwrap(), "x", "{}", &who(), "s").await, Outcome::NoAccess);
        assert_eq!(Hub::new("http://127.0.0.1:1", "a/b", KEY).unwrap().check().await, Outcome::Offline);
    }

    #[tokio::test]
    async fn 兩個人同時傳撞到會再試一次() {
        let (base, seen) = fake(&[PRIVATE, (409, "{}"), (201, "{}")]).await;
        assert_eq!(send_to(&Hub::new(&base, "a/b", KEY).unwrap(), "x", "{}", &who(), "s").await, Outcome::Ok);
        assert_eq!(seen.lock().unwrap().len(), 3);
    }

    #[tokio::test]
    async fn 已經有同名的檔案就不傳_不會蓋掉() {
        let (base, seen) = fake(&[PRIVATE, (422, "{}")]).await;
        assert_eq!(send_to(&Hub::new(&base, "a/b", KEY).unwrap(), "x", "{}", &who(), "s").await, Outcome::Failed);
        assert_eq!(seen.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn 是誰傳的_問不到也有東西() {
        let s = Sender::new(None, Some("ming".into()), None);
        assert_eq!((s.user.as_str(), s.computer.as_str()), ("ming", "不明"));
        let s = Sender::new(Some("  ".into()), None, Some("字".repeat(200)));
        assert_eq!((s.user.as_str(), s.computer.chars().count()), ("不明", 60));
        // 頁面自己帶的不算數，而且放在最前面
        let t = signed(r#"{"a":1,"from":{"user":"別人"}}"#, &who()).unwrap();
        assert!(!t.contains("別人") && t.find("from") < t.find("\"a\""));
        assert!(signed("[]", &who()).is_none());
        // 這台電腦真的問得到（不寫死是誰）
        let here = Sender::here().await;
        assert!(here.login != "不明" && here.computer != "不明", "{here:?}");
    }

    #[tokio::test]
    async fn 守則存在旁邊_抓不到不動原本的() {
        let dir = std::env::temp_dir().join(format!("aicut-notes-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        assert!(guide(&dir).await.is_none());
        let (base, seen) = fake(&[(200, "# 剪輯守則\n"), (404, "{}")]).await;
        let hub = Hub::new(&base, "a/b", KEY).unwrap();
        pull_guide(&dir, &hub).await;
        assert_eq!(guide(&dir).await.as_deref(), Some("# 剪輯守則\n"));
        assert_eq!(seen.lock().unwrap()[0].2["accept"], "application/vnd.github.raw+json");
        pull_guide(&dir, &hub).await;
        assert_eq!(guide(&dir).await.as_deref(), Some("# 剪輯守則\n"));
    }

    #[tokio::test]
    async fn 沒設定就沒有這個功能_記號檔沒有金鑰() {
        let dir = std::env::temp_dir().join(format!("aicut-notes-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        if BUILT_IN.is_none() {
            assert!(status(&dir).await.repo.is_none());
            assert_eq!(set_token(&dir, KEY).await.unwrap(), Outcome::NoRepo);
        }
        tokio::fs::write(dir.join(SOURCE_FILE), br#"{"notes":" someone/show-notes "}"#).await.unwrap();
        let s = status(&dir).await;
        assert_eq!((s.repo.as_deref(), s.has_token), (Some("someone/show-notes"), false));
        write_mark(&dir).await;
        assert!(status(&dir).await.has_token);
        assert!(!tokio::fs::read_to_string(dir.join(MARK_FILE)).await.unwrap().contains("github_pat"));
    }

    #[test]
    fn 名字與金鑰的檢查() {
        assert!(repo_ok("some-one/show.notes_1"));
        for bad in ["", "a", "a/", "/b", "a/b/c", "a/..", "a b/c", "https://x/y", "a/b?x=1"] {
            assert!(!repo_ok(bad), "{bad}");
        }
        assert_eq!(token_ok(&format!("  {KEY}\n")), Some(KEY));
        assert!(token_ok("short").is_none());
        assert!(token_ok("github_pat_with space_in_the_middle").is_none());
        assert!(token_ok("github_pat_中文_0123456789").is_none());
        assert_eq!(folder("EP73 前線/的女人們"), "EP73 前線 的女人們");
        assert_eq!(folder("../.."), "未命名");
        assert_eq!(folder("  "), "未命名");
        assert_eq!(folder(&"字".repeat(200)).chars().count(), 60);
    }
}
