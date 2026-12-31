// 最後更新：2026-12-30 20:11（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6；T3 Code）
// 修改摘要：新檔：把開出去的 AI 程式整組拴住，停止、逾時或剪輯台結束時一個都不留
//! 拴住開出去的程式：繩子一放開，那個程式和它開的程式全部結束。
//!
//! npm 裝的 codex 外面是一層 node，裡面才是真的；`kill_on_drop` 只結束外面那一層，
//! 而且剪輯台自己被結束時（關掉、換新版的 SIGTERM）根本輪不到它。
//!
//! 繩子是系統幫忙收的東西，剪輯台怎麼結束都會放開，正常關、SIGTERM、當掉、SIGKILL 都一樣：
//! - Mac、Linux：程式自己一組，另外開一個很小的 `sh` 守著一條管線。管線斷了就結束那一整組。
//! - Windows：放進 Job Object，最後一個 handle 關掉時系統會結束裡面全部。
//!
//! 拴不住的：自己跑去別組的程式（`setsid`），以及連守著的 `sh` 也一起被強制結束。

use tokio::process::{Child, Command};

/// 開之前先叫它自己一組，才能整組結束又不碰到別人。
pub fn own_group(c: &mut Command) {
    #[cfg(unix)]
    c.process_group(0);
    #[cfg(not(unix))]
    let _ = c;
}

#[cfg(unix)]
pub struct Leash(std::fs::File);

#[cfg(unix)]
impl Leash {
    /// 要先用 `own_group` 開。
    pub fn tie(child: &Child) -> std::io::Result<Leash> {
        let gone = || std::io::Error::from(std::io::ErrorKind::NotFound);
        let group = child.id().ok_or_else(gone)?;
        let mut c = crate::proc::cmd("/bin/sh");
        c.args(["-c", "read -r _; kill -s KILL -- \"-$1\"", "sh", &group.to_string()]);
        c.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        // 它也要自己一組：在終端機按 Ctrl-C 時不能跟剪輯台一起走
        own_group(&mut c);
        let pipe = c.spawn()?.stdin.take().ok_or_else(gone)?;
        Ok(Leash(pipe.into_owned_fd()?.into()))
    }
}

#[cfg(unix)]
impl Drop for Leash {
    fn drop(&mut self) {
        // 關掉管線就夠了；先說一聲，是怕剛好同時開的別的程式也拿到這條管線、讓它斷不了
        let _ = std::io::Write::write_all(&mut self.0, b"\n");
    }
}

#[cfg(windows)]
pub struct Leash(#[allow(dead_code)] std::os::windows::io::OwnedHandle);

#[cfg(windows)]
impl Leash {
    pub fn tie(child: &Child) -> std::io::Result<Leash> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        let process = child.raw_handle().ok_or_else(|| std::io::Error::from(std::io::ErrorKind::NotFound))?;
        let limits = job::Limits { basic: job::Basic { flags: job::KILL_ON_CLOSE, ..Default::default() }, ..Default::default() };
        // SAFETY：參數都是這裡自己的，`Limits` 的排列和系統的一樣（大小在編譯時核對）
        unsafe {
            let raw = job::CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if raw.is_null() {
                return Err(std::io::Error::last_os_error());
            }
            let owned = OwnedHandle::from_raw_handle(raw);
            let size = std::mem::size_of::<job::Limits>() as u32;
            if job::SetInformationJobObject(owned.as_raw_handle(), job::EXTENDED_LIMITS, (&raw const limits).cast(), size) == 0 || job::AssignProcessToJobObject(owned.as_raw_handle(), process) == 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(Leash(owned))
        }
    }
}

/// Windows 的 Job Object，只宣告用得到的（不為了三個函式多加套件）。
#[cfg(windows)]
mod job {
    use std::ffi::c_void;

    /// JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    pub const KILL_ON_CLOSE: u32 = 0x2000;
    /// JobObjectExtendedLimitInformation
    pub const EXTENDED_LIMITS: i32 = 9;

    /// JOBOBJECT_BASIC_LIMIT_INFORMATION
    #[repr(C)]
    #[derive(Default)]
    pub struct Basic {
        pub process_time: i64,
        pub job_time: i64,
        pub flags: u32,
        pub min_working_set: usize,
        pub max_working_set: usize,
        pub active_processes: u32,
        pub affinity: usize,
        pub priority: u32,
        pub scheduling: u32,
    }

    /// JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    #[repr(C)]
    #[derive(Default)]
    pub struct Limits {
        pub basic: Basic,
        pub io: [u64; 6],
        pub memory: [usize; 4],
    }

    #[cfg(target_pointer_width = "64")]
    const _: () = assert!(std::mem::size_of::<Limits>() == 144);

    #[link(name = "kernel32")]
    extern "system" {
        pub fn CreateJobObjectW(security: *const c_void, name: *const u16) -> *mut c_void;
        pub fn SetInformationJobObject(job: *mut c_void, class: i32, info: *const c_void, size: u32) -> i32;
        pub fn AssignProcessToJobObject(job: *mut c_void, process: *mut c_void) -> i32;
    }
}

#[cfg(all(test, unix))]
pub(crate) mod tests {
    use super::*;
    use std::path::{Path, PathBuf};
    use std::time::Duration;

    /// 假的 npm 版 codex：外面一層，裡面再開一個真的在跑的。兩個的編號寫進 `pids`。
    pub fn two_layers(pids: &Path) -> Command {
        let mut c = crate::proc::cmd("/bin/sh");
        c.args(["-c", "sleep 300 & echo \"$$ $!\" > \"$1.new\"; mv \"$1.new\" \"$1\"; wait", "sh"]).arg(pids);
        c
    }

    pub fn alive(pid: &str) -> bool {
        std::process::Command::new("/bin/kill").args(["-0", pid]).stderr(std::process::Stdio::null()).status().unwrap().success()
    }

    /// 等兩個都開好，回它們的編號。
    pub async fn started(pids: &Path) -> Vec<String> {
        for _ in 0..1000 {
            if let Ok(s) = std::fs::read_to_string(pids) {
                let all: Vec<String> = s.split_whitespace().map(String::from).collect();
                assert!(all.len() == 2 && all.iter().all(|p| alive(p)), "{all:?}");
                return all;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("程式沒有開起來");
    }

    pub async fn all_gone(pids: &[String]) -> bool {
        for _ in 0..500 {
            if !pids.iter().any(|p| alive(p)) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        false
    }

    fn note() -> PathBuf {
        std::env::temp_dir().join(format!("aicut-leash-{}", uuid::Uuid::new_v4()))
    }

    /// 不是測試：下面那個測試把這支測試程式再開一次，只跑這一個，當作「剪輯台」。
    #[tokio::test]
    async fn stand_in_for_the_editor() {
        let Some(pids) = std::env::var_os("AICUT_LEASH_TEST").map(PathBuf::from) else { return };
        let mut c = two_layers(&pids);
        own_group(&mut c);
        let child = c.kill_on_drop(true).spawn().unwrap();
        let _leash = Leash::tie(&child).unwrap();
        if std::env::var_os("AICUT_LEASH_QUIT").is_some() {
            started(&pids).await;
            // 正常關閉也不會跑 Drop
            std::process::exit(0);
        }
        tokio::time::sleep(Duration::from_secs(60)).await;
    }

    #[tokio::test]
    async fn nothing_is_left_when_the_editor_ends() {
        for how in ["quit", "TERM", "KILL"] {
            let pids = note();
            let mut c = Command::new(std::env::current_exe().unwrap());
            c.args(["--exact", "leash::tests::stand_in_for_the_editor"]).env("AICUT_LEASH_TEST", &pids).stdout(std::process::Stdio::null()).kill_on_drop(true);
            if how == "quit" {
                c.env("AICUT_LEASH_QUIT", "1");
            }
            let mut editor = c.spawn().unwrap();
            let ai = if how == "quit" {
                editor.wait().await.unwrap();
                std::fs::read_to_string(&pids).unwrap().split_whitespace().map(String::from).collect()
            } else {
                let ai = started(&pids).await;
                let me = editor.id().unwrap().to_string();
                assert!(std::process::Command::new("/bin/kill").args(["-s", how, &me]).status().unwrap().success());
                editor.wait().await.unwrap();
                ai
            };
            let _ = std::fs::remove_file(&pids);
            assert!(all_gone(&ai).await, "{how} 之後還有程式在跑");
        }
    }
}
