// 最後更新：2026-12-30 17:01（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6；T3 Code）
// 修改摘要：更正鎖法說明：上網搜尋時還留著哪些工具、個人規則檔擋不掉
//! Codex CLI 後端：結構化產出（判讀 / 審核 / 節目筆記）的第二個選擇。
//!
//! 為什麼只做結構化這一段：`codex exec --output-schema` 正好對得上 App 既有的
//! 「給 schema、要一份 JSON 回來」的用法。至於 AI 助手那條**工具迴圈**，
//! codex 要走 `$CODEX_HOME/config.toml` 的 `[mcp_servers]` 才連得到我們的 MCP server，
//! 那是使用者環境的設定、不是 App 能替他寫的，所以助手仍然只走 claude。
//! 這件事在設定畫面要講清楚，不要讓人以為切過去什麼都能用。
//!
//! 2026-12-26 用真的 codex 跑過一整集的逐字稿（分析章節、接順）。

use std::path::{Path, PathBuf};
use std::process::Stdio;

use tokio::io::AsyncWriteExt;

use crate::error::{AppError, AppResult};
use crate::proc;

/// 找得到的 CLI 執行檔（codex 與 agy 共用）。
pub struct CodexBin {
    pub program: String,
    pub prefix: Vec<String>,
    pub display: String,
}

fn classify(path: String) -> CodexBin {
    let lower = path.to_lowercase();
    if cfg!(windows) && (lower.ends_with(".cmd") || lower.ends_with(".bat")) {
        // 跟 claude 同一個處理：npm shim 走 cmd /C 會撞上 8191 字元上限，
        // 但 codex 的提示是走 stdin 的，所以這裡只要能啟動就好。
        CodexBin { program: "cmd".to_string(), prefix: vec!["/C".to_string(), path.clone()], display: path }
    } else {
        CodexBin { program: path.clone(), prefix: Vec::new(), display: path }
    }
}

pub(crate) async fn resolve_codex_bin() -> Option<CodexBin> {
    resolve_bin("AICUT_CODEX_BIN", "codex").await
}

/// 環境變數指定的優先，再來是 PATH 上的。
pub async fn resolve_bin(env: &str, name: &str) -> Option<CodexBin> {
    if let Ok(p) = std::env::var(env) {
        if !p.trim().is_empty() {
            return Some(classify(p));
        }
    }
    let found = proc::which(name).await;
    let mut fallback: Option<String> = None;
    for line in found {
        let lower = line.to_lowercase();
        if cfg!(windows) {
            if lower.ends_with(".exe") {
                return Some(classify(line));
            }
            if (lower.ends_with(".cmd") || lower.ends_with(".bat")) && fallback.is_none() {
                fallback = Some(line);
            }
        } else if fallback.is_none() {
            fallback = Some(line);
        }
    }
    fallback.map(classify)
}

pub fn make_cmd(bin: &CodexBin) -> tokio::process::Command {
    let mut c = proc::cmd(&bin.program);
    for a in &bin.prefix {
        c.arg(a);
    }
    c
}

/// 做別人送來的題目時用的鎖法，等於 claude 的 `CHAT_LOCKDOWN`：不能跑指令、不能碰檔案、不載入使用者的設定與外掛。
/// 接在 `exec_args` 後面用。光是 `--sandbox read-only` 不夠，那樣還是讀得到整台電腦。
///
/// 新的模型把工具都包在 code mode 裡，關掉它就什麼都叫不到；網路搜尋也在裡面，所以要搜尋時得留著。
/// 那時裡面除了搜尋，還有 apply_patch（唯讀沙箱會擋下寫檔）、goals、read_mcp_resource、看時間這幾個，
/// 沒有能讀檔或跑指令的（2026-12-30 用 codex 0.180 實際試過）。用了搜尋以外的，答案不收（`studio_link.rs`）。
/// `$CODEX_HOME/AGENTS.md` 沒有開關能不載入，要用之前先看它有沒有內容。
/// 不認得的名字 codex 會直接報錯停下來，不會默默沒鎖到。
pub fn lockdown(web: bool) -> Vec<String> {
    let mut v: Vec<String> = [
        "--ephemeral",
        "--ignore-user-config",
        "--ignore-rules",
        "--no-subagents",
        "-c",
        "approval_policy=\"never\"",
        "-c",
        "forced_login_method=\"chatgpt\"",
        "-c",
        "skills.include_instructions=false",
        "-c",
        "project_doc_max_bytes=0",
        "--web-search",
        if web { "live" } else { "disabled" },
    ]
    .map(String::from)
    .into();
    let off = ["shell_tool", "unified_exec", "view_image", "apps", "plugins", "hooks", "browser_use", "computer_use", "image_generation"];
    for f in off.into_iter().chain((!web).then_some("code_mode_host")) {
        v.extend(["--disable".to_string(), f.to_string()]);
    }
    v
}

/// `codex exec` 的旗標組法。抽出來是為了能在沒有安裝 codex 的機器上測。
///
/// - `--json`：JSONL 事件流（我們不靠它取結果，但它讓失敗時的 stderr/stdout 好讀）
/// - `--output-schema`：要求回應符合這份 schema
/// - `-o`：把最後一則訊息寫到檔案 —— **結果從這個檔案讀**，不從 stdout 撈，
///   因為 stdout 混著事件流，硬撈容易撿到別的 JSON。
/// - `--skip-git-repo-check`：使用者的音檔資料夾通常不是 git repo
pub fn exec_args(schema_path: &Path, out_path: &Path, model: Option<&str>, effort: Option<&str>) -> Vec<String> {
    let mut v = vec![
        "exec".to_string(),
        "--json".to_string(),
        "--skip-git-repo-check".to_string(),
        // 模型自己下的指令一律只能讀：使用者的 codex 設定就算開了可寫或全開，在這裡也不算數
        "--sandbox".to_string(),
        "read-only".to_string(),
        "--output-schema".to_string(),
        schema_path.to_string_lossy().into_owned(),
        "-o".to_string(),
        out_path.to_string_lossy().into_owned(),
    ];
    // 模型走 codex 自己的設定（`$CODEX_HOME/config.toml` 的 model）。
    // 只有使用者在我們這裡明確指定時才覆寫，否則不要多送旗標去賭它存在。
    if let Some(m) = model.filter(|s| !s.trim().is_empty()) {
        v.push("-c".to_string());
        v.push(format!("model=\"{m}\""));
    }
    if let Some(e) = effort.filter(|e| EFFORTS.contains(e)) {
        v.push("-c".to_string());
        v.push(format!("model_reasoning_effort=\"{e}\""));
    }
    v
}

/// 介面上給選的推理強度，由少到多。
pub const EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];

/// 一個可以選的模型。
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct AiModel {
    pub id: String,
    pub name: String,
    pub efforts: Vec<String>,
    pub default_effort: Option<String>,
    /// 這個模型會不會聽聲音（不是看哪一家，同一家也有不會聽的）。
    pub hears: bool,
}

/// 這個帳號能用的模型，以及 codex 自己現在的設定（模型、推理強度）。
#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct AiModels {
    pub models: Vec<AiModel>,
    pub model: Option<String>,
    pub effort: Option<String>,
}

/// codex 把帳號能用的模型存在 `models_cache.json`；格式不認得就回空的，前端有備用清單。
pub fn parse_models(json: &str) -> Vec<AiModel> {
    let v: serde_json::Value = serde_json::from_str(json).unwrap_or_default();
    let text = |m: &serde_json::Value, k: &str| m.get(k).and_then(|x| x.as_str()).map(str::to_string);
    let list = v.get("models").and_then(|m| m.as_array()).cloned().unwrap_or_default();
    list.iter()
        .filter(|m| text(m, "visibility").as_deref() == Some("list"))
        .filter_map(|m| {
            let id = text(m, "slug")?;
            let has: Vec<String> = m.get("supported_reasoning_levels")?.as_array()?.iter().filter_map(|l| text(l, "effort")).collect();
            let efforts = EFFORTS.iter().filter(|e| has.iter().any(|h| h == *e)).map(|e| e.to_string()).collect();
            let hears = m.get("input_modalities").and_then(|x| x.as_array()).is_some_and(|a| a.iter().any(|x| x.as_str() == Some("audio")));
            Some(AiModel { hears, name: text(m, "display_name").unwrap_or_else(|| id.clone()), id, efforts, default_effort: text(m, "default_reasoning_level") })
        })
        .collect()
}

/// `config.toml` 最上層的一個字串設定（第一個 `[區段]` 之前才算）。
pub fn config_value(toml: &str, key: &str) -> Option<String> {
    toml.lines()
        .map(str::trim)
        .take_while(|l| !l.starts_with('['))
        .find_map(|l| l.strip_prefix(key)?.trim_start().strip_prefix('=')?.trim().strip_prefix('"')?.split('"').next().map(str::to_string))
}

pub async fn models() -> AiModels {
    let Some(home) = std::env::var_os("CODEX_HOME").map(PathBuf::from).or_else(|| dirs::home_dir().map(|h| h.join(".codex"))) else {
        return AiModels::default();
    };
    let read = |name: &str| {
        let p = home.join(name);
        async move { tokio::fs::read_to_string(p).await.unwrap_or_default() }
    };
    let (cache, config) = tokio::join!(read("models_cache.json"), read("config.toml"));
    AiModels { models: parse_models(&cache), model: config_value(&config, "model"), effort: config_value(&config, "model_reasoning_effort") }
}

/// `--json` 事件流裡最後一則錯誤（`error` 或 `turn.failed`）的訊息。
pub fn event_error(stdout: &str) -> Option<String> {
    stdout.lines().rev().find_map(|line| {
        let v: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
        let msg = match v.get("type")?.as_str()? {
            "error" => v.get("message")?.as_str()?,
            "turn.failed" => v.get("error")?.get("message")?.as_str()?,
            _ => return None,
        };
        let msg = msg.trim();
        (!msg.is_empty()).then(|| msg.to_string())
    })
}

/// 把 `-o` 寫出來的那份最後訊息解析成 JSON（容忍 ```json 圍欄）。
pub fn parse_last_message(text: &str) -> Option<serde_json::Value> {
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(t) {
        return Some(v);
    }
    // 有些模型會把 JSON 包在 markdown 圍欄裡
    let stripped = t
        .trim_start_matches("```json")
        .trim_start_matches("```JSON")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    serde_json::from_str::<serde_json::Value>(stripped).ok().or_else(|| {
        // 最後一招：抓第一個 { 到最後一個 } 之間
        let s = t.find('{')?;
        let e = t.rfind('}')?;
        if e > s { serde_json::from_str::<serde_json::Value>(&t[s..=e]).ok() } else { None }
    })
}

/// （裝了沒、版本、登入了沒、路徑）。
pub async fn detect() -> (bool, Option<String>, bool, Option<String>) {
    let Some(bin) = resolve_codex_bin().await else {
        return (false, None, false, None);
    };
    let mut ver = make_cmd(&bin);
    ver.arg("--version");
    let mut login = make_cmd(&bin);
    login.args(["login", "status"]);
    let (ver, login) = tokio::join!(proc::probe(ver), proc::probe(login));
    let version = ver.and_then(|(_, out)| out.lines().next().map(|l| l.trim().to_string())).filter(|l| !l.is_empty());
    (true, version, login.is_some_and(|(ok, _)| ok), Some(bin.display.clone()))
}

/// 結構化產出：給 schema、要一份符合它的 JSON 回來。
pub async fn structured(
    workspace: PathBuf,
    prompt: String,
    schema: serde_json::Value,
    model: Option<String>,
    effort: Option<String>,
    system_prompt: Option<String>,
    timeout_ms: Option<u64>,
) -> AppResult<serde_json::Value> {
    let bin = resolve_codex_bin()
        .await
        .ok_or_else(|| AppError::Agent("還沒安裝 Codex，到「設定」看安裝指令".into()))?;

    // schema 與輸出都用暫存檔：schema 太長塞不進命令列，輸出從檔案讀才不會撈到事件流裡的別的 JSON
    let dir = std::env::temp_dir().join(format!("aicut-codex-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.map_err(|e| AppError::Io(format!("建立暫存資料夾失敗：{e}")))?;
    let schema_path = dir.join("schema.json");
    let out_path = dir.join("out.txt");
    tokio::fs::write(&schema_path, serde_json::to_vec(&schema).unwrap_or_default())
        .await
        .map_err(|e| AppError::Io(format!("寫入 schema 失敗：{e}")))?;

    let mut cmd = make_cmd(&bin);
    for a in exec_args(&schema_path, &out_path, model.as_deref(), effort.as_deref()) {
        cmd.arg(a);
    }
    cmd.current_dir(&workspace).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = cmd.spawn().map_err(|e| AppError::Agent(format!("啟動 codex 失敗：{e}")))?;

    // codex 沒有 --append-system-prompt，所以把系統提示接在使用者提示前面一起送進 stdin
    let full = match system_prompt.as_ref().filter(|s| !s.trim().is_empty()) {
        Some(sp) => format!("{sp}\n\n{prompt}"),
        None => prompt,
    };
    if let Some(mut stdin) = child.stdin.take() {
        tokio::spawn(async move {
            let _ = stdin.write_all(full.as_bytes()).await;
            let _ = stdin.shutdown().await;
        });
    }

    let timeout = std::time::Duration::from_millis(timeout_ms.unwrap_or(240_000));
    let out = match tokio::time::timeout(timeout, child.wait_with_output()).await {
        Ok(r) => r.map_err(|e| AppError::Agent(format!("codex 執行失敗：{e}")))?,
        Err(_) => {
            let _ = tokio::fs::remove_dir_all(&dir).await;
            return Err(AppError::Timeout(timeout.as_millis() as u64));
        }
    };

    let last = tokio::fs::read_to_string(&out_path).await.unwrap_or_default();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let _ = tokio::fs::remove_dir_all(&dir).await;

    if let Some(v) = parse_last_message(&last) {
        return Ok(v);
    }
    if !out.status.success() {
        // 真正的原因（額度用完、沒登入…）在事件流裡；stderr 開頭常常只是跟這次失敗無關的警告
        let msg = match event_error(&stdout) {
            Some(m) => m,
            None if stderr.trim().is_empty() => stdout.trim().to_string(),
            None => stderr.trim().to_string(),
        };
        return Err(AppError::Agent(if msg.is_empty() {
            format!("codex 以結束碼 {:?} 退出", out.status.code())
        } else {
            msg.chars().take(400).collect::<String>()
        }));
    }
    Err(AppError::Agent("codex 沒有回出符合 schema 的 JSON".into()))
}

// ---------------- 聽一段聲音 ----------------

/// `codex exec` 只能附圖片；附音檔要走 `codex app-server`（stdin / stdout 一行一個 JSON）。
/// `localAudio` 在官方的協定檔裡有，說明頁還沒寫，所以舊版不認得時要講得出原因。
fn hear_steps(clip: &Path, prompt: &str, schema: &serde_json::Value, model: &str, effort: &str, cwd: &Path) -> [serde_json::Value; 3] {
    use serde_json::json;
    let mut turn = json!({
        "threadId": "",
        "outputSchema": schema,
        "input": [{ "type": "text", "text": prompt, "text_elements": [] }, { "type": "localAudio", "path": clip }],
    });
    if EFFORTS.contains(&effort) {
        turn["effort"] = json!(effort);
    }
    [
        json!({ "id": 1, "method": "initialize", "params": { "clientInfo": { "name": "ai-podcast-cut", "title": "AI Podcast Cut", "version": env!("CARGO_PKG_VERSION") } } }),
        // ephemeral：這段對話不留在 codex 的紀錄裡
        json!({ "id": 2, "method": "thread/start", "params": { "model": model, "cwd": cwd, "sandbox": "read-only", "approvalPolicy": "never", "ephemeral": true } }),
        json!({ "id": 3, "method": "turn/start", "params": turn }),
    ]
}

fn hear_error(v: &serde_json::Value) -> String {
    let msg = v.get("message").and_then(|m| m.as_str()).unwrap_or("").trim();
    if msg.contains("localAudio") || msg.contains("unknown variant") {
        return "這一版的 codex 還不能送聲音，更新之後再試".into();
    }
    if msg.is_empty() { "ChatGPT 沒有回答".into() } else { msg.chars().take(400).collect() }
}

/// 讓 ChatGPT 聽一個小檔，照 schema 回答。
pub async fn hear(clip: &Path, prompt: &str, schema: &serde_json::Value, model: &str, effort: &str, timeout: std::time::Duration) -> AppResult<serde_json::Value> {
    use tokio::io::{AsyncBufReadExt, BufReader};
    let bin = resolve_codex_bin().await.ok_or_else(|| AppError::Agent("還沒安裝 Codex，到「設定」看安裝指令".into()))?;
    let cwd = clip.parent().unwrap_or(Path::new("."));
    let [hello, thread, mut turn] = hear_steps(clip, prompt, schema, model, effort, cwd);
    let mut cmd = make_cmd(&bin);
    cmd.arg("app-server").current_dir(cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let mut child = cmd.spawn().map_err(|e| AppError::Agent(format!("啟動 codex 失敗：{e}")))?;
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        return Err(AppError::Agent("啟動 codex 失敗".into()));
    };
    let talk = async {
        let mut lines = BufReader::new(stdout).lines();
        let mut said: Option<String> = None;
        stdin.write_all(format!("{hello}\n").as_bytes()).await?;
        while let Some(line) = lines.next_line().await? {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
            let method = v.get("method").and_then(|m| m.as_str()).unwrap_or("");
            if method.is_empty() {
                if let Some(e) = v.get("error") {
                    return Err(AppError::Agent(hear_error(e)));
                }
                match v.get("id").and_then(|i| i.as_i64()) {
                    Some(1) => stdin.write_all(format!("{}\n{thread}\n", serde_json::json!({ "method": "initialized" })).as_bytes()).await?,
                    Some(2) => {
                        turn["params"]["threadId"] = v.pointer("/result/thread/id").cloned().unwrap_or_default();
                        stdin.write_all(format!("{turn}\n").as_bytes()).await?;
                    }
                    _ => {}
                }
            } else if method == "item/completed" && v.pointer("/params/item/type").and_then(|t| t.as_str()) == Some("agentMessage") {
                said = v.pointer("/params/item/text").and_then(|t| t.as_str()).map(str::to_string);
            } else if method == "turn/completed" {
                if let Some(e) = v.pointer("/params/turn/error").filter(|e| !e.is_null()) {
                    return Err(AppError::Agent(hear_error(e)));
                }
                return said.as_deref().and_then(parse_last_message).ok_or_else(|| AppError::Agent("ChatGPT 沒有照格式回答，再試一次".into()));
            }
        }
        Err(AppError::Agent("codex 中途停了，再試一次".into()))
    };
    tokio::time::timeout(timeout, talk).await.unwrap_or(Err(AppError::Timeout(timeout.as_millis() as u64)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_error_reads_the_reason_from_the_event_stream() {
        let out = "{\"type\":\"thread.started\",\"thread_id\":\"x\"}\n{\"type\":\"turn.started\"}\n{\"type\":\"error\",\"message\":\"out of credits\"}\n{\"type\":\"turn.failed\",\"error\":{\"message\":\"out of credits (turn)\"}}\n";
        assert_eq!(event_error(out).as_deref(), Some("out of credits (turn)"));
        assert_eq!(event_error("{\"type\":\"error\",\"message\":\"nope\"}").as_deref(), Some("nope"));
        assert_eq!(event_error("not json\n{\"type\":\"turn.started\"}"), None);
        assert_eq!(event_error(""), None);
    }

    #[test]
    fn exec_args_uses_output_file_not_stdout() {
        let a = exec_args(Path::new("/tmp/s.json"), Path::new("/tmp/o.txt"), None, None);
        assert!(a.contains(&"exec".to_string()));
        assert!(a.contains(&"--output-schema".to_string()));
        // 結果一定要從 -o 的檔案讀：stdout 混著 --json 的事件流，硬撈會撿到別的 JSON
        assert!(a.contains(&"-o".to_string()));
        assert!(a.contains(&"/tmp/o.txt".to_string()));
        // 使用者的音檔資料夾通常不是 git repo
        assert!(a.contains(&"--skip-git-repo-check".to_string()));
    }

    #[test]
    fn model_flag_only_when_asked() {
        let none = exec_args(Path::new("s"), Path::new("o"), None, None);
        assert!(!none.iter().any(|x| x.starts_with("model=")));
        let some = exec_args(Path::new("s"), Path::new("o"), Some("gpt-5.5"), None);
        assert!(some.contains(&"model=\"gpt-5.5\"".to_string()));
        // 空字串等於沒指定，不要送一個 model="" 出去
        let empty = exec_args(Path::new("s"), Path::new("o"), Some("  "), None);
        assert!(!empty.iter().any(|x| x.starts_with("model=")));
    }

    #[test]
    fn parses_plain_json() {
        let v = parse_last_message(r#"{"a":1}"#).unwrap();
        assert_eq!(v["a"], 1);
    }

    #[test]
    fn parses_fenced_json() {
        let v = parse_last_message("```json\n{\"a\":2}\n```").unwrap();
        assert_eq!(v["a"], 2);
    }

    #[test]
    fn parses_json_with_surrounding_prose() {
        // 模型有時候會多寫一句話，schema 模式下不該發生，但別為此整個失敗
        let v = parse_last_message("這是結果：\n{\"a\":3}\n希望有幫助").unwrap();
        assert_eq!(v["a"], 3);
    }

    #[test]
    fn empty_is_none() {
        assert!(parse_last_message("").is_none());
        assert!(parse_last_message("   \n ").is_none());
        assert!(parse_last_message("完全沒有 JSON").is_none());
    }

    #[test]
    fn model_commands_are_read_only() {
        let a = exec_args(Path::new("s"), Path::new("o"), None, None);
        let i = a.iter().position(|x| x == "--sandbox").expect("--sandbox");
        assert_eq!(a[i + 1], "read-only");
    }

    #[test]
    fn lockdown_leaves_nothing_but_search() {
        let off = |web| {
            let a = lockdown(web);
            a.windows(2).filter(|w| w[0] == "--disable").map(|w| w[1].clone()).collect::<Vec<_>>()
        };
        for must in ["shell_tool", "unified_exec", "view_image", "apps", "plugins", "hooks"] {
            assert!(off(false).iter().any(|x| x == must) && off(true).iter().any(|x| x == must), "{must}");
        }
        assert!(off(false).contains(&"code_mode_host".to_string()));
        assert!(!off(true).contains(&"code_mode_host".to_string()));
        let mode = |web| lockdown(web).windows(2).find(|w| w[0] == "--web-search").map(|w| w[1].clone()).unwrap();
        assert_eq!((mode(false).as_str(), mode(true).as_str()), ("disabled", "live"));
        assert!(lockdown(false).contains(&"--ignore-user-config".to_string()));
    }

    #[test]
    fn effort_flag_only_for_known_levels() {
        let with = |e| exec_args(Path::new("s"), Path::new("o"), None, e);
        assert!(with(Some("xhigh")).contains(&"model_reasoning_effort=\"xhigh\"".to_string()));
        assert!(!with(Some("")).iter().any(|x| x.contains("effort")));
        assert!(!with(Some("a\"b")).iter().any(|x| x.contains("effort")));
    }

    #[test]
    fn models_come_from_the_account_cache() {
        let j = r#"{"models":[
            {"slug":"a","display_name":"A","visibility":"list","default_reasoning_level":"low","supported_reasoning_levels":[{"effort":"high"},{"effort":"low"},{"effort":"ultra"}]},
            {"slug":"b","display_name":"B","visibility":"hide","supported_reasoning_levels":[]}]}"#;
        let m = parse_models(j);
        assert_eq!(m.len(), 1);
        assert_eq!(m[0].efforts, ["low", "high"]);
        assert!(!m[0].hears);
        assert!(parse_models(r#"{"models":[{"slug":"a","visibility":"list","input_modalities":["text","audio"],"supported_reasoning_levels":[]}]}"#)[0].hears);
        assert_eq!(m[0].default_effort.as_deref(), Some("low"));
        assert!(parse_models("壞掉").is_empty());
    }

    #[test]
    fn hearing_is_read_only_and_leaves_no_history() {
        let s = serde_json::json!({ "type": "object" });
        let [_, thread, turn] = hear_steps(Path::new("/c/hear/a.mp3"), "聽", &s, "m", "low", Path::new("/c/hear"));
        assert_eq!(thread["params"]["sandbox"], "read-only");
        assert_eq!(thread["params"]["approvalPolicy"], "never");
        assert_eq!(thread["params"]["ephemeral"], true);
        assert_eq!(turn["params"]["input"][1], serde_json::json!({ "type": "localAudio", "path": "/c/hear/a.mp3" }));
        assert_eq!(turn["params"]["effort"], "low");
        let [_, _, plain] = hear_steps(Path::new("a"), "聽", &s, "m", "", Path::new("."));
        assert!(plain["params"].get("effort").is_none());
    }

    #[test]
    fn an_old_codex_says_to_update() {
        assert!(hear_error(&serde_json::json!({ "message": "Invalid request: unknown variant `localAudio`" })).contains("更新"));
        assert_eq!(hear_error(&serde_json::json!({ "message": "out of credits" })), "out of credits");
        assert!(!hear_error(&serde_json::json!({})).is_empty());
    }

    #[test]
    fn config_value_reads_top_level_only() {
        let t = "model = \"m1\"\nmodel_reasoning_effort = \"high\" # 註解\n[profiles.x]\nmodel = \"m2\"\nother = \"z\"\n";
        assert_eq!(config_value(t, "model").as_deref(), Some("m1"));
        assert_eq!(config_value(t, "model_reasoning_effort").as_deref(), Some("high"));
        assert_eq!(config_value(t, "other"), None);
    }
}
