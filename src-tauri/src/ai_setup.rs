// 最後更新：2026-12-29 05:27（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：Windows 也能按一下就安裝 AI（各家官方的 PowerShell 安裝指令）
//! 幫使用者裝好、登入 AI，不用開終端機。
//!
//! 安裝：跑各家官方的安裝指令（寫死在這裡，前端只能選哪一家，不能送指令進來）。
//! 登入：啟動官方程式自己的登入流程，它會打開瀏覽器，登入完自動結束。
//! 帳號密碼與憑證都只在官方程式和瀏覽器之間，這裡看不到也不讀。

use std::process::Stdio;
use std::time::Duration;

use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::sync::Notify;

use crate::error::{AppError, AppResult};
use crate::proc;

/// 使用者按了取消。同一時間只會有一個在跑。
static CANCEL: Notify = Notify::const_new();

/// 去瀏覽器登入可能要找密碼、收驗證碼，給 10 分鐘。
const LIMIT: Duration = Duration::from_secs(600);

fn install_script(backend: &str) -> Option<&'static str> {
    Some(match backend {
        "claude" => "curl -fsSL https://claude.ai/install.sh | bash",
        "codex" => "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=true sh",
        "antigravity" => "curl -fsSL https://antigravity.google/cli/install.sh | bash",
        _ => return None,
    })
}

/// Windows：同一家官方的 PowerShell 安裝指令。
fn install_script_windows(backend: &str) -> Option<&'static str> {
    Some(match backend {
        "claude" => "irm https://claude.ai/install.ps1 | iex",
        "codex" => "$env:CODEX_NON_INTERACTIVE='true'; irm https://chatgpt.com/codex/install.ps1 | iex",
        "antigravity" => "irm https://antigravity.google/cli/install.ps1 | iex",
        _ => return None,
    })
}

/// 安裝程式會把自己的資料夾加進「之後開的程式」的 PATH，已經開著的這個程式看不到。
/// 裝完重讀一次，不然要重開剪輯台才找得到剛裝好的東西。
async fn reload_windows_path() {
    let mut c = proc::cmd("powershell");
    c.args(["-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path','User') + ';' + [Environment]::GetEnvironmentVariable('Path','Machine')"]);
    let Some((true, out)) = proc::probe(c).await else { return };
    let cur = std::env::var_os("PATH").unwrap_or_default();
    let mut dirs: Vec<std::path::PathBuf> = std::env::split_paths(&cur).collect();
    for d in std::env::split_paths(out.trim()) {
        if !d.as_os_str().is_empty() && !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    if let Ok(p) = std::env::join_paths(dirs) {
        std::env::set_var("PATH", p);
    }
}

async fn login_command(backend: &str) -> Option<Command> {
    let (mut c, args): (Command, &[&str]) = match backend {
        "claude" => (crate::agent::make_cmd(&crate::agent::resolve_claude_bin().await?), &["auth", "login"]),
        "codex" => (crate::codex::make_cmd(&crate::codex::resolve_codex_bin().await?), &["login"]),
        "antigravity" => (crate::codex::make_cmd(&crate::codex::resolve_bin("AICUT_AGY_BIN", "agy").await?), &["login"]),
        _ => return None,
    };
    c.args(args);
    Some(c)
}

/// 只留最後一行有字的，那通常就是原因。
fn reason(out: &str) -> String {
    out.lines().map(str::trim).rfind(|l| !l.is_empty()).unwrap_or("").chars().take(200).collect()
}

async fn run(mut c: Command, limit: Duration) -> AppResult<()> {
    c.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).kill_on_drop(true);
    if let Some(home) = proc::home_dir() {
        c.current_dir(home);
    }
    let mut child = c.spawn().map_err(|e| AppError::Agent(format!("啟動失敗：{e}")))?;
    // 有的會停在「需要的話貼上代碼」等輸入；開著不寫，它才會繼續等瀏覽器回來
    let _stdin = child.stdin.take();
    let mut stderr = child.stderr.take().expect("stderr");
    let err = tokio::spawn(async move {
        let mut s = Vec::new();
        let _ = stderr.read_to_end(&mut s).await;
        String::from_utf8_lossy(&s).into_owned()
    });
    let status = tokio::select! {
        r = child.wait() => r?,
        _ = CANCEL.notified() => return Err(AppError::Canceled),
        _ = tokio::time::sleep(limit) => return Err(AppError::Timeout(limit.as_millis() as u64)),
    };
    if status.success() {
        return Ok(());
    }
    let why = reason(&err.await.unwrap_or_default());
    Err(AppError::Agent(if why.is_empty() { format!("沒有完成（結束碼 {:?}）", status.code()) } else { why }))
}

/// 裝好這家的官方程式。
#[tauri::command]
pub async fn ai_install(backend: String) -> AppResult<()> {
    let script = install_script(&backend).ok_or_else(|| AppError::Invalid(format!("不認得的 AI：{backend}")))?;
    if cfg!(windows) {
        let script = install_script_windows(&backend).ok_or_else(|| AppError::Invalid(format!("不認得的 AI：{backend}")))?;
        let mut c = proc::cmd("powershell");
        c.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script]);
        run(c, LIMIT).await?;
        reload_windows_path().await;
        return Ok(());
    }
    let mut c = proc::cmd("bash");
    // pipefail：下載失敗時不要當成裝好了
    c.args(["-c", &format!("set -o pipefail; {script}")]);
    run(c, LIMIT).await
}

/// 打開瀏覽器登入，等到登入完才回來。
#[tauri::command]
pub async fn ai_login(backend: String) -> AppResult<()> {
    let c = login_command(&backend).await.ok_or_else(|| AppError::Agent("還沒安裝".into()))?;
    run(c, LIMIT).await
}

#[tauri::command]
pub fn ai_setup_cancel() {
    CANCEL.notify_waiters();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_backends_can_run_anything() {
        assert!(install_script("claude").is_some() && install_script("codex").is_some() && install_script("antigravity").is_some());
        assert!(install_script("rm -rf /").is_none());
        for b in ["claude", "codex", "antigravity"] {
            assert!(install_script_windows(b).is_some_and(|s| s.contains("https://") && s.ends_with("| iex")));
        }
        assert!(install_script_windows("rm -rf /").is_none());
    }

    #[test]
    fn reason_is_the_last_line_with_text() {
        assert_eq!(reason("下載中\n錯誤：沒有網路\n\n"), "錯誤：沒有網路");
        assert_eq!(reason(""), "");
    }

    #[tokio::test]
    async fn cancel_stops_a_waiting_login() {
        let mut c = proc::cmd("sleep");
        c.arg("30");
        let t = tokio::spawn(run(c, LIMIT));
        tokio::time::sleep(Duration::from_millis(300)).await;
        ai_setup_cancel();
        assert!(matches!(t.await.unwrap(), Err(AppError::Canceled)));
    }

    #[tokio::test]
    async fn failure_says_why() {
        let mut c = proc::cmd("bash");
        c.args(["-c", "echo 壞了 >&2; exit 3"]);
        assert!(run(c, LIMIT).await.unwrap_err().message().contains("壞了"));
    }
}
