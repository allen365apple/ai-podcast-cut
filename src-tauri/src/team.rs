// 最後更新：2026-12-29 05:27（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：共用詞表與規則包的網址也可以在編譯時寫好，發給夥伴的版本裝好就會抓
//! 一個節目的夥伴共用同一份詞表和上架規則包。兩樣都是節目自己的內容，不寫進程式：
//! 放在設定資料夾的 `team/` 底下（`glossary.txt`、`publish-pack.json`）。
//!
//! 這兩個檔在 GitHub 上的網址有兩個來源：同一個資料夾的 `source.json`，
//! 或是編譯時就寫好的（`AICUT_TEAM_GLOSSARY`、`AICUT_TEAM_PACK`，發給夥伴的版本用，裝好就會抓）。
//! `source.json` 有寫的那一項優先。介面打開時就去抓最新的蓋過來；
//! 沒網路、抓失敗、內容不對都不動原本那一份。兩邊都沒寫的電腦什麼都不會抓。
//!
//! 介面的網頁不能連外（CSP 只准連自己），所以由這裡去抓。只抓 GitHub 的純文字檔：
//! 網址由檔案決定，不能讓它變成「叫這支程式去連任何地方」。

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::error::AppResult;

const HOST: &str = "raw.githubusercontent.com";
/// 詞表幾 KB、規則包幾十 KB；超過這個大小的不是我們要的檔。
const MAX_BYTES: usize = 2 * 1024 * 1024;
const SOURCE_FILE: &str = "source.json";
const GLOSSARY_FILE: &str = "glossary.txt";
const PACK_FILE: &str = "publish-pack.json";

#[derive(Deserialize, Default)]
struct Source {
    #[serde(default)]
    glossary: String,
    #[serde(default)]
    pack: String,
}

/// 編譯時寫好的來源（詞表, 規則包）。
const BUILT_IN: (Option<&str>, Option<&str>) = (option_env!("AICUT_TEAM_GLOSSARY"), option_env!("AICUT_TEAM_PACK"));

/// `source.json` 沒寫的那一項，用編譯時寫好的。
fn with_built_in(mut src: Source, built_in: (Option<&str>, Option<&str>)) -> Source {
    if src.glossary.trim().is_empty() {
        src.glossary = built_in.0.unwrap_or_default().to_string();
    }
    if src.pack.trim().is_empty() {
        src.pack = built_in.1.unwrap_or_default().to_string();
    }
    src
}

#[derive(Serialize, Default)]
pub struct Files {
    pub glossary: Option<String>,
    pub pack: Option<String>,
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    /// 沒有設定網址。
    None,
    Same,
    Updated,
    Failed,
}

#[derive(Serialize)]
pub struct Synced {
    pub glossary: Outcome,
    pub pack: Outcome,
}

pub fn dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(crate::store::app_config_dir(app)?.join("team"))
}

/// 手上現有的那一份（不連網路）。
pub async fn read(dir: &Path) -> Files {
    Files { glossary: local(&dir.join(GLOSSARY_FILE), false).await, pack: local(&dir.join(PACK_FILE), true).await }
}

async fn local(path: &Path, json: bool) -> Option<String> {
    if tokio::fs::metadata(path).await.ok()?.len() > MAX_BYTES as u64 {
        return None;
    }
    accept(&tokio::fs::read(path).await.ok()?, json)
}

/// 照 `source.json` 去抓最新的；有變才寫檔。
pub async fn sync(dir: &Path) -> Synced {
    let src: Source = match tokio::fs::read(dir.join(SOURCE_FILE)).await {
        Ok(b) => serde_json::from_slice(&b).unwrap_or_default(),
        Err(_) => Source::default(),
    };
    let src = with_built_in(src, BUILT_IN);
    if src.glossary.trim().is_empty() && src.pack.trim().is_empty() {
        return Synced { glossary: Outcome::None, pack: Outcome::None };
    }
    // 只靠編譯時寫好的來源時，這個資料夾還不存在
    let _ = tokio::fs::create_dir_all(dir).await;
    // 不跟著轉址走：轉去別的主機就等於繞過上面只准 GitHub 的限制
    let http = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build();
    let Ok(http) = http else { return Synced { glossary: Outcome::Failed, pack: Outcome::Failed } };
    let (glossary, pack) = tokio::join!(one(&http, dir, &src.glossary, GLOSSARY_FILE, false), one(&http, dir, &src.pack, PACK_FILE, true));
    Synced { glossary, pack }
}

async fn one(http: &reqwest::Client, dir: &Path, url: &str, file: &str, json: bool) -> Outcome {
    if url.trim().is_empty() {
        return Outcome::None;
    }
    let Some(url) = checked(url) else { return Outcome::Failed };
    let Some(text) = pull(http, url).await.and_then(|b| accept(&b, json)) else { return Outcome::Failed };
    let to = dir.join(file);
    if tokio::fs::read(&to).await.is_ok_and(|old| old == text.as_bytes()) {
        return Outcome::Same;
    }
    // 先寫旁邊再換過去：寫到一半斷掉不會留下半個檔
    let part = dir.join(format!("{file}.part"));
    if tokio::fs::write(&part, text.as_bytes()).await.is_err() || tokio::fs::rename(&part, &to).await.is_err() {
        return Outcome::Failed;
    }
    Outcome::Updated
}

/// 只收 `https://raw.githubusercontent.com/...`：沒有帳號密碼、沒有另外指定連接埠。
fn checked(url: &str) -> Option<reqwest::Url> {
    let u = reqwest::Url::parse(url.trim()).ok()?;
    let ok = u.scheme() == "https" && u.host_str() == Some(HOST) && u.port().is_none() && u.username().is_empty() && u.password().is_none();
    ok.then_some(u)
}

async fn pull(http: &reqwest::Client, url: reqwest::Url) -> Option<Vec<u8>> {
    let mut res = http.get(url).send().await.ok()?;
    if !res.status().is_success() || res.content_length().is_some_and(|n| n > MAX_BYTES as u64) {
        return None;
    }
    let mut out = Vec::new();
    while let Some(b) = res.chunk().await.ok()? {
        if out.len() + b.len() > MAX_BYTES {
            return None;
        }
        out.extend_from_slice(&b);
    }
    Some(out)
}

/// 是不是我們要的檔：有內容的純文字，不是網頁；規則包還要是 JSON 物件。
fn accept(bytes: &[u8], json: bool) -> Option<String> {
    if bytes.len() > MAX_BYTES {
        return None;
    }
    let text = std::str::from_utf8(bytes).ok()?;
    let body = text.trim_start_matches('\u{feff}').trim();
    if body.is_empty() || body.starts_with('<') {
        return None;
    }
    if json && !serde_json::from_str::<serde_json::Value>(body).is_ok_and(|v| v.is_object()) {
        return None;
    }
    Some(text.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_file_wins_over_the_built_in_one() {
        let built_in = (Some("https://raw.githubusercontent.com/a/b/main/g.md"), Some("https://raw.githubusercontent.com/a/b/main/p.json"));
        let s = with_built_in(Source { glossary: "https://raw.githubusercontent.com/x/y/main/mine.txt".into(), pack: " ".into() }, built_in);
        assert_eq!(s.glossary, "https://raw.githubusercontent.com/x/y/main/mine.txt");
        assert_eq!(s.pack, built_in.1.unwrap());
        let none = with_built_in(Source::default(), (None, None));
        assert!(none.glossary.is_empty() && none.pack.is_empty());
    }

    #[test]
    fn 只收_github_的純文字網址() {
        assert!(checked("https://raw.githubusercontent.com/someone/show/main/docs/glossary.txt").is_some());
        assert!(checked("  https://raw.githubusercontent.com/someone/show/main/a.json \n").is_some());
        for bad in [
            "http://raw.githubusercontent.com/a/b/main/c.txt",
            "https://example.com/c.txt",
            "https://raw.githubusercontent.com.example.com/c.txt",
            "https://raw.githubusercontent.com:8443/a/b/main/c.txt",
            "https://user:pw@raw.githubusercontent.com/a/b/main/c.txt",
            "https://raw.githubusercontent.com@example.com/c.txt",
            "http://localhost:5480/api/ping",
            "file:///etc/passwd",
            "",
        ] {
            assert!(checked(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn 網頁_空檔_壞掉的規則包都不收() {
        assert!(accept("阿土伯=阿土柏\n".as_bytes(), false).is_some());
        assert!(accept(b"  \n", false).is_none());
        assert!(accept(b"<!doctype html><html>404</html>", false).is_none());
        assert!(accept(&[0xff, 0xfe, 0x00], false).is_none());
        assert!(accept(br#"{"name":"x"}"#, true).is_some());
        assert!(accept(br#"["x"]"#, true).is_none());
        assert!(accept(br#"{"name":"#, true).is_none());
        assert!(accept(&vec![b'a'; MAX_BYTES + 1], false).is_none());
    }

    #[tokio::test]
    async fn 沒有設定網址就什麼都不抓() {
        let dir = std::env::temp_dir().join(format!("aicut-team-{}", std::process::id()));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        let r = sync(&dir).await;
        assert_eq!((r.glossary, r.pack), (Outcome::None, Outcome::None));
        tokio::fs::write(dir.join(SOURCE_FILE), br#"{"glossary":"https://example.com/a.txt"}"#).await.unwrap();
        let r = sync(&dir).await;
        assert_eq!((r.glossary, r.pack), (Outcome::Failed, Outcome::None));
        tokio::fs::write(dir.join(GLOSSARY_FILE), "阿土伯\n").await.unwrap();
        let f = read(&dir).await;
        assert_eq!(f.glossary.as_deref(), Some("阿土伯\n"));
        assert!(f.pack.is_none());
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
}
