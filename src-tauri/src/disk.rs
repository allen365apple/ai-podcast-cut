// 最後更新：2027-01-02 05:21（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：寫大檔之前先看硬碟還剩多少
//! 一份錄音動不動好幾 GB：寫之前先看放不放得下，不要寫到一半才失敗。
use std::path::Path;

use crate::error::{AppError, AppResult};

/// 另外留這麼多給系統和別的程式。
const SPARE: u64 = 1 << 30;

/// path 所在的硬碟還剩多少。path 還不存在就看它的上一層；看不出來回 None。
pub fn free_bytes(path: &Path) -> Option<u64> {
    free(path.ancestors().find(|p| p.is_dir())?)
}

#[cfg(unix)]
fn free(dir: &Path) -> Option<u64> {
    // POSIX 格式：第二行的第四欄是剩下幾 KB。前兩欄之後都是數字，掛載點的名字有空格也不影響
    let out = std::process::Command::new("df").arg("-Pk").arg(dir).env("LC_ALL", "C").output().ok()?;
    parse_df(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(any(unix, test))]
fn parse_df(text: &str) -> Option<u64> {
    let line = text.lines().nth(1)?;
    let at = line.split_whitespace().position(|w| w.ends_with('%'))?;
    line.split_whitespace().nth(at.checked_sub(1)?)?.parse::<u64>().ok().map(|kb| kb * 1024)
}

#[cfg(windows)]
fn free(dir: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(dir: *const u16, free: *mut u64, total: *mut u64, all_free: *mut u64) -> i32;
    }
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut free = 0u64;
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) };
    (ok != 0).then_some(free)
}

fn check(need: u64, free: u64) -> AppResult<()> {
    if need + SPARE <= free {
        return Ok(());
    }
    let gb = |b: u64| format!("{:.1}", b as f64 / 1e9);
    Err(AppError::Io(format!("硬碟空間不夠：這次要寫 {} GB，只剩 {} GB（另外要留 1 GB）", gb(need), gb(free))))
}

/// 在 out 那裡再寫 need 個 byte 放不放得下。看不出剩多少就不擋。
pub fn room_for(out: &Path, need: u64) -> AppResult<()> {
    free_bytes(out).map_or(Ok(()), |free| check(need, free))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_so_when_it_will_not_fit() {
        assert!(check(1 << 30, 3 << 30).is_ok());
        let e = check(5_000_000_000, 4_000_000_000).unwrap_err().to_string();
        assert!(e.contains("5.0 GB") && e.contains("4.0 GB"), "{e}");
    }

    #[test]
    fn reads_what_is_left_even_when_the_folder_is_not_there_yet() {
        let text = "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s5 482797652 300 84000000 79% /System/Volumes/Data\n";
        assert_eq!(parse_df(text), Some(84_000_000 * 1024));
        assert_eq!(parse_df("Filesystem 1024-blocks Used Available Capacity Mounted on\n//me@nas/my show 100 40 60 40% /Volumes/my show\n"), Some(60 * 1024));
        assert!(free_bytes(&std::env::temp_dir().join("還沒有").join("a.wav")).unwrap() > 0);
    }
}
