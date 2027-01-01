// 最後更新：2027-01-02 04:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新建。找到這台電腦自己的上架工作台、把它叫起來，不用貼連接碼
//! 這台電腦自己的上架工作台。
//!
//! 工作台裝好會在固定的資料夾留兩個檔：`link.json`（可以重複用的連接碼）和 `start`（把它叫起來）。
//! 讀得到那個資料夾的就是同一個使用者，所以不用再貼一次連接碼。沒有那個資料夾的電腦，這裡什麼都不做。
//!
//! - 位置寫死，由家目錄算；`link.json` 裡面寫的東西只當連接碼用，不會拿來當要執行的路徑。
//! - 讀、執行之前都先看：不是捷徑、擁有者是自己、別人不能改。
//! - `start` 不吃參數，環境只留 `KEEP` 那幾個：金鑰、節目內容都不會跟過去。
//! - 測試用 `AICUT_LOCAL_STUDIO_DIR` 換位置；只換了資料夾（`AICUT_DATA_DIR`）的試用版當作沒有，不會連到平常用的那一份。

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Deserialize;

const KEEP: [&str; 5] = ["HOME", "PATH", "USER", "LANG", "TMPDIR"];
/// `start` 自己最多等 25 秒。
const WAIT: Duration = Duration::from_secs(30);
const MAX_LINK: u64 = 4096;
const MAX_WHY: usize = 200;

pub fn dir() -> Option<PathBuf> {
    let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty());
    pick(var("AICUT_LOCAL_STUDIO_DIR").map(PathBuf::from), var("AICUT_DATA_DIR").is_some(), dirs::home_dir())
}

fn pick(set: Option<PathBuf>, trial: bool, home: Option<PathBuf>) -> Option<PathBuf> {
    match set {
        Some(d) => d.is_absolute().then_some(d),
        None if trial || !cfg!(target_os = "macos") => None,
        None => home.map(|h| h.join("Library/Application Support/episode-studio")),
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Dir,
    File,
    Program,
}

/// 真的是自己的：不是捷徑、擁有者是自己、別人不能改。
#[cfg(unix)]
fn mine(path: &Path, kind: Kind) -> bool {
    use std::os::unix::fs::MetadataExt;
    extern "C" {
        fn geteuid() -> u32;
    }
    let Ok(m) = std::fs::symlink_metadata(path) else { return false };
    let right = if kind == Kind::Dir { m.is_dir() } else { m.is_file() };
    // SAFETY: geteuid 沒有參數、不會失敗
    right && m.uid() == unsafe { geteuid() } && m.mode() & 0o022 == 0 && (kind != Kind::Program || m.mode() & 0o100 != 0)
}

#[cfg(not(unix))]
fn mine(_: &Path, _: Kind) -> bool {
    false
}

/// 連接碼。沒有工作台、檔案不對都是 `None`；網址對不對由 `studio_link.rs` 檢查。
pub fn link(dir: &Path) -> Option<String> {
    #[derive(Deserialize)]
    struct File {
        v: u32,
        link: String,
    }
    let path = dir.join("link.json");
    if !mine(dir, Kind::Dir) || !mine(&path, Kind::File) || std::fs::metadata(&path).ok()?.len() > MAX_LINK {
        return None;
    }
    let f: File = serde_json::from_slice(&std::fs::read(&path).ok()?).ok()?;
    (f.v == 1).then_some(f.link)
}

/// 確定工作台開著：沒開就叫起來，等到能用才回來。錯誤是給人看的一句話。
pub async fn wake(dir: &Path) -> Result<(), String> {
    wake_within(dir, WAIT).await
}

async fn wake_within(dir: &Path, wait: Duration) -> Result<(), String> {
    // 開剪輯台和按「上架」可能同時來：一個一個來，後面那個馬上就好
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = ONE.lock().await;
    let start = dir.join("start");
    if !mine(dir, Kind::Dir) || !mine(&start, Kind::Program) {
        return Err("這台電腦上的工作台不完整，重新安裝一次".into());
    }
    // 用檔案接，不用管線：萬一工作台沿用了它，管線會讓這裡等不到結束
    let said = Said::new().map_err(|e| e.to_string())?;
    let out = std::fs::File::create(&said.0).map_err(|e| e.to_string())?;
    let mut cmd = tokio::process::Command::new(&start);
    cmd.current_dir(dir).env_clear().envs(KEEP.iter().filter_map(|k| std::env::var_os(k).map(|v| (k, v))));
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(out).kill_on_drop(true);
    #[cfg(unix)]
    cmd.process_group(0);
    let mut child = cmd.spawn().map_err(|_| "這台電腦上的工作台打不開".to_string())?;
    match tokio::time::timeout(wait, child.wait()).await {
        Ok(Ok(s)) if s.success() => Ok(()),
        Ok(_) => Err(said.first_line().unwrap_or_else(|| "這台電腦上的工作台打不開".into())),
        Err(_) => Err("這台電腦上的工作台太久沒有回應".into()),
    }
}

/// `start` 說的原因。看完就收掉。
struct Said(PathBuf);

impl Said {
    fn new() -> std::io::Result<Said> {
        let path = std::env::temp_dir().join(format!("aicut-start-{}", uuid::Uuid::new_v4()));
        std::fs::File::create_new(&path)?;
        Ok(Said(path))
    }

    fn first_line(&self) -> Option<String> {
        use std::io::Read;
        let mut raw = Vec::new();
        std::fs::File::open(&self.0).ok()?.take(4096).read_to_end(&mut raw).ok()?;
        let text = String::from_utf8_lossy(&raw);
        let line: String = text.lines().map(str::trim).find(|l| !l.is_empty())?.chars().filter(|c| !c.is_control()).take(MAX_WHY).collect();
        (!line.is_empty()).then_some(line)
    }
}

impl Drop for Said {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    struct Home(PathBuf);

    impl Home {
        fn new() -> Home {
            let d = std::env::temp_dir().join(format!("aicut-local-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&d).unwrap();
            let h = Home(d);
            h.mode("", 0o700);
            h
        }
        fn put(&self, name: &str, text: &str, mode: u32) {
            std::fs::write(self.0.join(name), text).unwrap();
            self.mode(name, mode);
        }
        fn mode(&self, name: &str, mode: u32) {
            let p = if name.is_empty() { self.0.clone() } else { self.0.join(name) };
            std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode)).unwrap();
        }
    }

    impl Drop for Home {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    const LINK: &str = r#"{"v":1,"link":"http://127.0.0.1:5580/#abcdefgh1"}"#;

    #[test]
    fn a_trial_copy_never_finds_the_real_one() {
        let home = || Some(PathBuf::from("/Users/me"));
        assert_eq!(pick(None, true, home()), None);
        assert_eq!(pick(Some("/tmp/x".into()), true, home()), Some("/tmp/x".into()));
        assert_eq!(pick(Some("x/y".into()), false, home()), None);
        if cfg!(target_os = "macos") {
            assert_eq!(pick(None, false, home()), Some("/Users/me/Library/Application Support/episode-studio".into()));
        }
    }

    #[test]
    fn reads_the_link_only_when_nobody_else_could_have_written_it() {
        let h = Home::new();
        assert_eq!(link(&h.0), None);
        h.put("link.json", LINK, 0o600);
        assert_eq!(link(&h.0).as_deref(), Some("http://127.0.0.1:5580/#abcdefgh1"));
        for (name, bad, good) in [("link.json", 0o620, 0o600), ("link.json", 0o602, 0o600), ("", 0o777, 0o700)] {
            h.mode(name, bad);
            assert_eq!(link(&h.0), None, "{name} {bad:o}");
            h.mode(name, good);
        }
        assert!(link(&h.0).is_some());
        for bad in [r#"{"v":2,"link":"http://127.0.0.1:5580/#abcdefgh1"}"#, r#"{"v":1}"#, "", "[]"] {
            h.put("link.json", bad, 0o600);
            assert_eq!(link(&h.0), None, "{bad}");
        }
        h.put("link.json", &format!("{LINK}{}", " ".repeat(5000)), 0o600);
        assert_eq!(link(&h.0), None);
    }

    #[test]
    fn shortcuts_and_other_peoples_files_do_not_count() {
        let h = Home::new();
        h.put("real.json", LINK, 0o600);
        symlink(h.0.join("real.json"), h.0.join("link.json")).unwrap();
        assert_eq!(link(&h.0), None);
        let way = Home::new();
        symlink(&h.0, way.0.join("dir")).unwrap();
        assert!(!mine(&way.0.join("dir"), Kind::Dir));
        // 系統的檔案：擁有者不是自己
        assert!(!mine(Path::new("/bin/ls"), Kind::Program));
    }

    #[tokio::test]
    async fn starts_it_with_no_arguments_and_a_bare_environment() {
        let h = Home::new();
        h.put("start", "#!/bin/sh\necho \"$#\" > args\n/usr/bin/env | /usr/bin/cut -d= -f1 > env\n", 0o700);
        assert_eq!(wake(&h.0).await, Ok(()));
        assert_eq!(std::fs::read_to_string(h.0.join("args")).unwrap().trim(), "0");
        // sh 自己會加這幾個
        let extra = ["PWD", "OLDPWD", "SHLVL", "_", "__CF_USER_TEXT_ENCODING"];
        for k in std::fs::read_to_string(h.0.join("env")).unwrap().lines() {
            assert!(KEEP.contains(&k) || extra.contains(&k), "{k}");
        }
    }

    #[tokio::test]
    async fn says_why_in_one_line() {
        let h = Home::new();
        h.put("start", "#!/bin/sh\nprintf '\\n埠號被別的程式用走了\\n第二行\\n' >&2\nexit 3\n", 0o700);
        assert_eq!(wake(&h.0).await, Err("埠號被別的程式用走了".into()));
        h.put("start", "#!/bin/sh\nexit 1\n", 0o700);
        assert!(wake(&h.0).await.unwrap_err().contains("打不開"));
    }

    #[tokio::test]
    async fn never_runs_what_it_should_not_and_never_waits_forever() {
        let h = Home::new();
        h.put("real", "#!/bin/sh\ntouch ran\n", 0o700);
        symlink(h.0.join("real"), h.0.join("start")).unwrap();
        assert!(wake(&h.0).await.is_err());
        std::fs::remove_file(h.0.join("start")).unwrap();
        for mode in [0o600, 0o720, 0o702] {
            h.put("start", "#!/bin/sh\ntouch ran\n", mode);
            assert!(wake(&h.0).await.is_err(), "{mode:o}");
        }
        assert!(!h.0.join("ran").exists());
        h.put("start", "#!/bin/sh\nexec sleep 20\n", 0o700);
        assert!(wake_within(&h.0, Duration::from_millis(300)).await.unwrap_err().contains("太久"));
    }

    #[tokio::test]
    async fn what_it_leaves_running_does_not_hold_us() {
        let h = Home::new();
        h.put("start", "#!/bin/sh\nsleep 5 &\n", 0o700);
        let t = std::time::Instant::now();
        assert_eq!(wake(&h.0).await, Ok(()));
        assert!(t.elapsed() < Duration::from_secs(3));
    }
}
