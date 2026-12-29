// 最後更新：2026-12-29 19:18（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：專案的舊版本：每 10 分鐘留一份，隔天回來的第一次存檔也會留
//! 自動儲存會一直蓋同一個檔，剪壞了又關掉頁面就回不去。所以蓋掉之前，隔一段時間把舊的那份壓縮留下來。
//!
//! 放在設定資料夾的 `versions/<媒體 id>/<存檔時間>_<成品長度>.json.gz`。用媒體 id 而不是檔名分：
//! 暫存檔另存成正式的專案之後，前面的版本還找得到。
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde_json::Value;

use crate::error::{AppError, AppResult};

const EVERY_MS: u64 = 10 * 60 * 1000;
/// 最近的留這麼多份；更早的每天只留最後一份。
const KEEP: usize = 20;
/// 解開之後最多這麼大（跟專案檔的上限一樣）。
const MAX_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Version {
    pub name: String,
    /// 那一份是什麼時候存的（毫秒）。
    pub at: u64,
    /// 成品多長；看不出來是 0。
    pub out_ms: u64,
}

fn io(what: &str) -> impl Fn(std::io::Error) -> AppError + '_ {
    move |e| AppError::Storage(format!("{what}：{e}"))
}

/// 檔名看得懂才算一份版本；別的檔不碰。
fn parse(name: &str) -> Option<Version> {
    let (at, out) = name.strip_suffix(".json.gz")?.split_once('_')?;
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(at) || !digits(out) {
        return None;
    }
    Some(Version { name: name.to_string(), at: at.parse().ok()?, out_ms: out.parse().ok()? })
}

/// 這份專案是哪一集：第一個媒體的 id。
pub fn key_of(doc: &Value) -> Option<String> {
    safe_key(doc["media"][0]["id"].as_str()?).map(str::to_string)
}

fn safe_key(k: &str) -> Option<&str> {
    (!k.is_empty() && k.len() <= 64 && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')).then_some(k)
}

fn dir_of(root: &Path, key: &str) -> AppResult<PathBuf> {
    let key = safe_key(key).ok_or_else(|| AppError::Invalid("看不懂是哪一集".into()))?;
    Ok(root.join("versions").join(key))
}

fn out_ms(doc: &Value) -> u64 {
    let id = doc["activeMediaId"].as_str().or_else(|| doc["media"][0]["id"].as_str()).unwrap_or_default();
    let clips = doc["analysis"][id]["timeline"]["tracks"][0]["clips"].as_array();
    let n = |c: &Value, k: &str| c[k].as_f64().unwrap_or(0.0);
    clips.into_iter().flatten().map(|c| n(c, "startMs") + n(c, "outMs") - n(c, "inMs")).fold(0.0, f64::max).max(0.0) as u64
}

/// 新的在前。
pub fn list(root: &Path, key: &str) -> AppResult<Vec<Version>> {
    let dir = dir_of(root, key)?;
    if !dir.is_dir() {
        return Ok(vec![]);
    }
    let mut out: Vec<Version> = std::fs::read_dir(&dir).map_err(io("讀不到舊版本"))?.flatten().filter_map(|e| parse(&e.file_name().to_string_lossy())).collect();
    out.sort_by(|a, b| b.at.cmp(&a.at));
    Ok(out)
}

fn day(at: u64) -> String {
    chrono::DateTime::from_timestamp_millis(at as i64).map(|d| d.with_timezone(&chrono::Local).format("%Y%m%d").to_string()).unwrap_or_default()
}

/// 該丟掉哪幾份。list 是新的在前。
fn extra(list: &[Version]) -> Vec<&Version> {
    let mut last = String::new();
    list.iter()
        .enumerate()
        .filter(|(i, v)| {
            let d = day(v.at);
            let first = d != last;
            last = d;
            *i >= KEEP && !first
        })
        .map(|(_, v)| v)
        .collect()
}

fn mtime(p: &Path) -> AppResult<u64> {
    let t = std::fs::metadata(p).and_then(|m| m.modified()).map_err(io("讀不到專案檔"))?;
    Ok(t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64))
}

/// 把 project 現在的內容留一份。離上一份不到 10 分鐘就不留；now = 現在幾點，None = 馬上留（要換成別的版本之前）。
/// 跟現在比、不跟檔案的時間比：隔天回來第一次存檔，前一天收工的樣子才留得下來。
pub fn keep(root: &Path, key: &str, project: &Path, now: Option<u64>) -> AppResult<bool> {
    if !project.is_file() {
        return Ok(false);
    }
    let dir = dir_of(root, key)?;
    let at = mtime(project)?;
    let newest = list(root, key)?.first().map_or(0, |v| v.at);
    if at <= newest || now.is_some_and(|n| n.saturating_sub(newest) < EVERY_MS) {
        return Ok(false);
    }
    let bytes = std::fs::read(project).map_err(io("讀不到專案檔"))?;
    let doc: Value = serde_json::from_slice(&bytes).map_err(|e| AppError::Storage(format!("專案檔不是合法 JSON：{e}")))?;
    // 同一個檔名換過別的錄音：那份不是這一集的
    if key_of(&doc).as_deref() != Some(key) {
        return Ok(false);
    }
    std::fs::create_dir_all(&dir).map_err(io("建不了放舊版本的資料夾"))?;
    let to = dir.join(format!("{at}_{}.json.gz", out_ms(&doc)));
    let tmp = dir.join(format!("{at}.tmp"));
    let mut gz = flate2::write::GzEncoder::new(std::fs::File::create(&tmp).map_err(io("寫不了舊版本"))?, flate2::Compression::fast());
    gz.write_all(&bytes).and_then(|()| gz.finish()?.sync_all()).map_err(io("寫不了舊版本"))?;
    std::fs::rename(&tmp, &to).map_err(io("寫不了舊版本"))?;
    for v in extra(&list(root, key)?) {
        let _ = std::fs::remove_file(dir.join(&v.name));
    }
    Ok(true)
}

/// 把 project 換成那一份。現在的樣子先留下來，換錯了還能換回來。
pub fn restore(root: &Path, key: &str, name: &str, project: &Path) -> AppResult<()> {
    let v = parse(name).ok_or_else(|| AppError::Invalid("看不懂這個版本".into()))?;
    let file = std::fs::File::open(dir_of(root, key)?.join(&v.name)).map_err(io("打不開這個版本"))?;
    let mut bytes = Vec::new();
    flate2::read::GzDecoder::new(file).take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(io("這個版本壞了"))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(AppError::Invalid("這個版本太大了".into()));
    }
    let doc: Value = serde_json::from_slice(&bytes).map_err(|e| AppError::Storage(format!("這個版本壞了：{e}")))?;
    if key_of(&doc).as_deref() != Some(key) {
        return Err(AppError::Invalid("這個版本不是這一集的".into()));
    }
    keep(root, key, project, None)?;
    let tmp = PathBuf::from(format!("{}.tmp", project.to_string_lossy()));
    std::fs::write(&tmp, &bytes).map_err(io("寫入專案失敗"))?;
    std::fs::rename(&tmp, project).map_err(io("更新專案檔失敗"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, SystemTime};

    fn doc(id: &str, out: u64) -> Value {
        serde_json::json!({ "media": [{ "id": id }], "activeMediaId": id, "analysis": { id: { "timeline": { "tracks": [{ "clips": [
            { "startMs": 0, "inMs": 500, "outMs": 1500 }, { "startMs": 1000, "inMs": 5000, "outMs": 4000 + out }] }] } } } })
    }
    fn write(p: &Path, d: &Value, mins: u64) {
        std::fs::write(p, d.to_string()).unwrap();
        let t = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000 + mins * 60);
        std::fs::File::options().write(true).open(p).unwrap().set_modified(t).unwrap();
    }
    fn at(mins: u64) -> Option<u64> {
        Some((1_700_000_000 + mins * 60) * 1000)
    }
    fn setup() -> (PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!("aicut-ver-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let p = root.join("a.aicut.json");
        (root, p)
    }

    #[test]
    fn 十分鐘留一份_換回去之前先留現在的() {
        let (root, p) = setup();
        assert!(!keep(&root, "m1", &p, at(0)).unwrap(), "還沒有檔");
        write(&p, &doc("m1", 9000), 0);
        assert!(keep(&root, "m1", &p, at(0)).unwrap());
        write(&p, &doc("m1", 8000), 9);
        assert!(!keep(&root, "m1", &p, at(9)).unwrap(), "不到十分鐘");
        write(&p, &doc("m1", 7000), 10);
        assert!(keep(&root, "m1", &p, at(10)).unwrap());
        write(&p, &doc("m1", 100), 12);
        let l = list(&root, "m1").unwrap();
        assert_eq!(l.iter().map(|v| v.out_ms).collect::<Vec<_>>(), [7000, 9000]);

        restore(&root, "m1", &l[1].name, &p).unwrap();
        let now: Value = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(now, doc("m1", 9000));
        let l = list(&root, "m1").unwrap();
        assert_eq!(l.len(), 3, "剪壞的那份也留著");
        restore(&root, "m1", &l[0].name, &p).unwrap();
        assert_eq!(out_ms(&serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap()), 1000);
    }

    #[test]
    fn 隔天回來_前一天收工的樣子要留() {
        let (root, p) = setup();
        write(&p, &doc("m1", 9000), 0);
        assert!(keep(&root, "m1", &p, at(1)).unwrap());
        write(&p, &doc("m1", 8000), 9); // 又剪了九分鐘就收工
        assert!(keep(&root, "m1", &p, at(900)).unwrap());
        assert!(!keep(&root, "m1", &p, at(900)).unwrap(), "同一份不重複留");
        assert_eq!(list(&root, "m1").unwrap()[0].out_ms, 8000);
    }

    #[test]
    fn 別集的不混進來_怪檔名不碰() {
        let (root, p) = setup();
        write(&p, &doc("m2", 9000), 0);
        assert!(!keep(&root, "m1", &p, at(0)).unwrap());
        assert!(keep(&root, "m2", &p, at(0)).unwrap());
        assert!(list(&root, "m1").unwrap().is_empty());
        std::fs::write(root.join("versions/m2/筆記.txt"), "x").unwrap();
        assert_eq!(list(&root, "m2").unwrap().len(), 1);
        for bad in ["../a.json.gz", "1_2.json", "_1.json.gz", "x_1.json.gz"] {
            assert!(restore(&root, "m2", bad, &p).is_err());
        }
        assert!(list(&root, "../m2").is_err());
        assert!(restore(&root, "m1", &list(&root, "m2").unwrap()[0].name, &p).is_err());
    }

    #[test]
    fn 最近二十份_更早的每天留最後一份() {
        let v = |mins: u64| Version { name: format!("{mins}"), at: 1_700_000_000_000 + mins * 60_000, out_ms: 0 };
        let days: Vec<Version> = (0..3u64).rev().flat_map(|d| (0..15u64).rev().map(move |i| v(d * 1440 + i))).collect();
        let gone = extra(&days);
        assert_eq!(gone.len(), 45 - 20 - 1, "最早那天留最後一份");
        assert!(gone.iter().all(|x| x.at < days[19].at && x.name != "14"));
    }
}
