// 最後更新：2026-12-29 18:11（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：Gemini 能聽片段：用它自己的 read_file 打開資料夾裡唯一的那個小檔；記下哪個模型會聽
//! Antigravity CLI（`agy`）後端：用自己的 Google 訂閱跑 Gemini，不用 API 金鑰。
//!
//! 只啟動使用者自己裝、自己登入的官方程式，走它公開的非互動模式；
//! 不讀它的登入憑證，也不直接打它背後的服務（條款不允許）。
//!
//! 提示從 stdin 送：逐字稿一集四、五萬字，塞進命令列參數在 Windows 會超過長度上限。
//! `agy` 只有在 `--input-format stream-json` 時才讀 stdin。

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use tokio::io::AsyncWriteExt;

use crate::codex::{make_cmd, resolve_bin, AiModel, AiModels, CodexBin, EFFORTS};
use crate::error::{AppError, AppResult};
use crate::proc;

/// 沒指定時用這個：一集逐字稿約 40 秒；更大的模型要 100 到 450 秒，分出來的章節差不多。
/// 哪天選的模型下架，`structured` 會改用 agy 自己的預設。
const DEFAULT_MODEL: &str = "gemini-helium-medium";

/// `agy` 會自己去翻檔案、跑指令。非互動模式下那些都會被擋掉，結果是「成功但沒有內容」。
const NO_TOOLS: &str = "不要使用任何工具、不要執行指令、不要讀寫檔案。需要的內容都在下面，直接回答。";

/// 實測（2026-12-29）只有 Neon 聽得準；Helium、Carbon 常常只拿到文字，或分不出大小聲。
const HEARS: &str = "neon";

async fn resolve_agy_bin() -> Option<CodexBin> {
    resolve_bin("AICUT_AGY_BIN", "agy").await
}

pub fn exec_args(schema_path: &Path, model: Option<&str>, timeout: Duration) -> Vec<String> {
    let mut v: Vec<String> = ["--disable-slash-commands", "--sandbox", "--input-format", "stream-json", "--output-format", "stream-json", "--json-schema"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    v.push(schema_path.to_string_lossy().into_owned());
    v.push("--print-timeout".to_string());
    v.push(format!("{}s", timeout.as_secs().max(1)));
    if let Some(m) = model {
        v.push("--model".to_string());
        v.push(m.to_string());
    }
    v
}

/// stdin 的那一行：一個使用者訊息，一行一個 JSON。
pub fn input_line(system_prompt: Option<&str>, prompt: &str) -> String {
    let sp = system_prompt.map(str::trim).filter(|s| !s.is_empty()).map(|s| format!("{s}\n\n")).unwrap_or_default();
    let msg = serde_json::json!({ "event": "user", "message": { "content": format!("{sp}{NO_TOOLS}\n\n{prompt}") } });
    format!("{msg}\n")
}

/// 從事件流取出結果。
///
/// `status` 是 SUCCESS 不代表有答案：工具被擋掉時它照樣回 SUCCESS，只是沒有 `structured_output`。
/// 錯誤訊息只留第一行，模型名稱錯的時候它會把整份模型清單都附上來。
pub fn parse_result(stdout: &str) -> Result<serde_json::Value, String> {
    let result = stdout
        .lines()
        .filter_map(|l| serde_json::from_str::<serde_json::Value>(l.trim()).ok())
        .filter(|v| v.get("event").and_then(|e| e.as_str()) == Some("result"))
        .filter_map(|mut v| v.get_mut("result").map(serde_json::Value::take))
        .next_back()
        .ok_or_else(String::new)?;
    let error = result.get("error").and_then(|e| e.as_str()).and_then(|e| e.lines().next()).unwrap_or("").trim().to_string();
    if result.get("status").and_then(|s| s.as_str()) != Some("SUCCESS") || !error.is_empty() {
        return Err(if error.is_empty() { "Gemini 執行失敗".into() } else { error });
    }
    match result.get("structured_output") {
        Some(v) if !v.is_null() => Ok(v.clone()),
        _ => Err("Gemini 沒有照格式回答，再試一次".into()),
    }
}

fn is_bad_model(msg: &str) -> bool {
    msg.contains("invalid model")
}

fn friendly(msg: String) -> String {
    let low = msg.to_lowercase();
    if low.contains("authentication") || low.contains("not signed in") {
        "Gemini 還沒登入。在「終端機」執行 agy login".into()
    } else {
        msg.chars().take(400).collect()
    }
}

/// （裝了沒、版本、登入了沒、路徑）。`--status` 會印出帳號，所以只看結束碼，不留輸出。
pub async fn detect() -> (bool, Option<String>, bool, Option<String>) {
    let Some(bin) = resolve_agy_bin().await else {
        return (false, None, false, None);
    };
    let mut ver = make_cmd(&bin);
    ver.arg("--version");
    let mut login = make_cmd(&bin);
    login.args(["login", "--status"]);
    let (ver, login) = tokio::join!(proc::probe(ver), proc::probe(login));
    let version = ver.and_then(|(_, out)| out.lines().next().map(|l| l.trim().to_string())).filter(|l| !l.is_empty());
    (true, version, login.is_some_and(|(ok, _)| ok), Some(bin.display.clone()))
}

/// `agy models` 一行一個：`gemini-helium-medium<Tab>Gemini Helium (Medium)`。
/// 同一個模型每種推理強度各一行，收成一個；別家的模型用它們自己的訂閱，不列在這裡。
pub fn parse_models(out: &str) -> Vec<AiModel> {
    let mut list: Vec<AiModel> = Vec::new();
    for (slug, label) in out.lines().filter_map(|l| l.trim().split_once('\t')) {
        let Some((id, effort)) = slug.rsplit_once('-').filter(|(id, e)| id.starts_with("gemini-") && EFFORTS.contains(e)) else { continue };
        let name = label.split(" (").next().unwrap_or(label).trim();
        match list.iter_mut().find(|m| m.id == id) {
            Some(m) => m.efforts.push(effort.to_string()),
            None => list.push(AiModel { id: id.to_string(), name: name.to_string(), efforts: vec![effort.to_string()], default_effort: Some("medium".into()), hears: id.contains(HEARS) }),
        }
    }
    for m in &mut list {
        m.efforts.sort_by_key(|e| EFFORTS.iter().position(|x| x == e));
    }
    list
}

pub async fn models() -> AiModels {
    let Some(bin) = resolve_agy_bin().await else { return AiModels::default() };
    let mut c = make_cmd(&bin);
    c.arg("models");
    let models = proc::probe(c).await.map(|(_, out)| parse_models(&out)).unwrap_or_default();
    AiModels { models, model: DEFAULT_MODEL.rsplit_once('-').map(|(id, _)| id.to_string()), effort: Some("medium".into()) }
}

async fn exec(bin: &CodexBin, workspace: &Path, schema_path: &Path, model: Option<&str>, input: String, timeout: Duration) -> AppResult<std::process::Output> {
    let mut cmd = make_cmd(bin);
    // 讓它自己先逾時，才拿得到它寫的錯誤原因
    cmd.args(exec_args(schema_path, model, timeout.saturating_sub(Duration::from_secs(5))));
    cmd.current_dir(workspace).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = cmd.spawn().map_err(|e| AppError::Agent(format!("啟動 agy 失敗：{e}")))?;
    if let Some(mut stdin) = child.stdin.take() {
        tokio::spawn(async move {
            let _ = stdin.write_all(input.as_bytes()).await;
            let _ = stdin.shutdown().await;
        });
    }
    match tokio::time::timeout(timeout, child.wait_with_output()).await {
        Ok(r) => r.map_err(|e| AppError::Agent(format!("agy 執行失敗：{e}"))),
        Err(_) => Err(AppError::Timeout(timeout.as_millis() as u64)),
    }
}

fn answer(out: &std::process::Output) -> Result<serde_json::Value, String> {
    match parse_result(&String::from_utf8_lossy(&out.stdout)) {
        Ok(v) if out.status.success() => Ok(v),
        Ok(_) => Err(format!("agy 以結束碼 {:?} 退出", out.status.code())),
        Err(e) if !e.is_empty() => Err(e),
        Err(_) => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            let line = stderr.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
            Err(if line.is_empty() { format!("agy 以結束碼 {:?} 退出", out.status.code()) } else { line.to_string() })
        }
    }
}

async fn run(bin: &CodexBin, workspace: &Path, schema_path: &Path, model: Option<&str>, input: String, timeout: Duration) -> AppResult<Result<serde_json::Value, String>> {
    Ok(answer(&exec(bin, workspace, schema_path, model, input, timeout).await?))
}

/// 它有沒有真的把檔案打開。沒打開還回答，就是照文字猜的。
pub fn opened_file(stdout: &str) -> bool {
    stdout.lines().filter_map(|l| serde_json::from_str::<serde_json::Value>(l.trim()).ok()).any(|v| {
        let s = v.get("step_update");
        let is = |k: &str, want: &str| s.and_then(|s| s.get(k)).and_then(|x| x.as_str()) == Some(want);
        is("tool_name", "read_file") && is("state", "DONE")
    })
}

/// 讓 Gemini 聽一個小檔。`agy` 的訊息只能放文字，所以把檔案單獨放進一個新資料夾，請它自己打開。
/// 模型不在就直接失敗，不退回預設：預設的那個不會聽。
pub async fn hear(clip: &Path, prompt: &str, schema: &serde_json::Value, model: &str, timeout: Duration) -> AppResult<serde_json::Value> {
    let bin = resolve_agy_bin().await.ok_or_else(|| AppError::Agent("還沒安裝 Antigravity CLI（agy），到「設定」看安裝指令".into()))?;
    let dir = std::env::temp_dir().join(format!("aicut-agy-{}", uuid::Uuid::new_v4()));
    let room = dir.join("clip");
    let schema_path = dir.join("schema.json");
    let text = format!("先用 read_file 打開工作資料夾裡的 clip.mp3 來聽。除了這個，不要用其他工具、不要執行指令、不要讀寫別的檔案。\n\n{prompt}");
    let input = format!("{}\n", serde_json::json!({ "event": "user", "message": { "content": text } }));
    let out = async {
        tokio::fs::create_dir_all(&room).await?;
        tokio::fs::copy(clip, room.join("clip.mp3")).await?;
        tokio::fs::write(&schema_path, serde_json::to_vec(schema).unwrap_or_default()).await?;
        exec(&bin, &room, &schema_path, Some(model), input, timeout).await
    }
    .await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    let out = out?;
    let v = answer(&out).map_err(|e| AppError::Agent(friendly(e)))?;
    if !opened_file(&String::from_utf8_lossy(&out.stdout)) {
        return Err(AppError::Agent("Gemini 沒有打開聲音檔，再試一次".into()));
    }
    Ok(v)
}

/// 結構化產出：給 schema、要一份符合它的 JSON 回來。
pub async fn structured(workspace: PathBuf, prompt: String, schema: serde_json::Value, model: Option<String>, system_prompt: Option<String>, timeout_ms: Option<u64>) -> AppResult<serde_json::Value> {
    let model = model.filter(|m| !m.trim().is_empty()).unwrap_or_else(|| DEFAULT_MODEL.to_string());
    let bin = resolve_agy_bin().await.ok_or_else(|| AppError::Agent("還沒安裝 Antigravity CLI（agy），到「設定」看安裝指令".into()))?;
    let dir = std::env::temp_dir().join(format!("aicut-agy-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.map_err(|e| AppError::Io(format!("建立暫存資料夾失敗：{e}")))?;
    let schema_path = dir.join("schema.json");
    let input = input_line(system_prompt.as_deref(), &prompt);
    let total = Duration::from_millis(timeout_ms.unwrap_or(240_000));
    let started = Instant::now();

    let out = async {
        tokio::fs::write(&schema_path, serde_json::to_vec(&schema).unwrap_or_default())
            .await
            .map_err(|e| AppError::Io(format!("寫入 schema 失敗：{e}")))?;
        match run(&bin, &workspace, &schema_path, Some(&model), input.clone(), total).await? {
            Err(e) if is_bad_model(&e) => run(&bin, &workspace, &schema_path, None, input, total.saturating_sub(started.elapsed())).await,
            r => Ok(r),
        }
    }
    .await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    out?.map_err(|e| AppError::Agent(friendly(e)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const INIT: &str = r#"{"event":"init","conversation_id":"x","init":{"tools":["grep_search"]}}"#;

    #[test]
    fn args_read_the_prompt_from_stdin() {
        let a = exec_args(Path::new("/tmp/s.json"), Some("m"), Duration::from_secs(595));
        let has = |k: &str, v: &str| a.windows(2).any(|w| w[0] == k && w[1] == v);
        assert!(has("--input-format", "stream-json") && has("--output-format", "stream-json"));
        assert!(has("--json-schema", "/tmp/s.json") && has("--print-timeout", "595s") && has("--model", "m"));
        assert!(a.contains(&"--sandbox".to_string()));
        assert!(!a.contains(&"-p".to_string()));
        // 0 對 agy 是「不限時」
        assert!(exec_args(Path::new("s"), None, Duration::ZERO).contains(&"1s".to_string()));
        assert!(!exec_args(Path::new("s"), None, Duration::ZERO).contains(&"--model".to_string()));
    }

    #[test]
    fn input_is_one_line_even_with_newlines() {
        let l = input_line(Some("你是剪輯師"), "第一句\n第二句 \"引號\"");
        assert_eq!(l.matches('\n').count(), 1);
        let v: serde_json::Value = serde_json::from_str(l.trim()).unwrap();
        let c = v["message"]["content"].as_str().unwrap();
        assert_eq!(v["event"], "user");
        assert!(c.starts_with("你是剪輯師") && c.contains(NO_TOOLS) && c.ends_with("第一句\n第二句 \"引號\""));
    }

    #[test]
    fn takes_the_structured_output() {
        let out = format!("{INIT}\n{}\n", r#"{"event":"result","result":{"status":"SUCCESS","response":"{}","structured_output":{"a":1}}}"#);
        assert_eq!(parse_result(&out).unwrap()["a"], 1);
    }

    #[test]
    fn success_without_output_is_an_error() {
        let out = format!("{INIT}\n{}\n", r#"{"event":"result","result":{"status":"SUCCESS","response":""}}"#);
        assert!(parse_result(&out).unwrap_err().contains("沒有照格式"));
    }

    #[test]
    fn error_keeps_only_the_first_line() {
        let out = r#"{"event":"result","result":{"status":"ERROR","error":"invalid model selection: nope\nAvailable models:\n  A\n  B"}}"#;
        let e = parse_result(out).unwrap_err();
        assert_eq!(e, "invalid model selection: nope");
        assert!(is_bad_model(&e));
    }

    #[test]
    fn no_result_event_falls_back_to_stderr() {
        assert_eq!(parse_result(INIT).unwrap_err(), "");
        assert_eq!(parse_result("").unwrap_err(), "");
    }

    #[test]
    fn signed_out_says_what_to_do() {
        assert!(friendly("authentication failed or timed out".into()).contains("agy login"));
        assert_eq!(friendly("quota exceeded".into()), "quota exceeded");
    }

    #[test]
    fn hearing_needs_a_real_read() {
        let step = |tool: &str, state: &str| format!("{INIT}\n{{\"event\":\"step_update\",\"step_update\":{{\"state\":\"{state}\",\"step_type\":\"tool\",\"tool_name\":\"{tool}\"}}}}\n");
        assert!(opened_file(&step("read_file", "DONE")));
        assert!(!opened_file(&step("read_file", "ERROR")));
        assert!(!opened_file(&step("list_dir", "DONE")));
        assert!(!opened_file(INIT));
    }

    #[test]
    fn models_are_grouped_by_effort() {
        let m = parse_models("Fetching available models...\ngemini-4-neon-high\tGemini Neon (High)\ngemini-4-neon-low\tGemini Neon (Low)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\n");
        assert_eq!(m.len(), 1);
        assert_eq!((m[0].id.as_str(), m[0].name.as_str()), ("gemini-4-neon", "Gemini Neon"));
        assert_eq!(m[0].efforts, ["low", "high"]);
        assert!(m[0].hears);
        assert!(!parse_models("gemini-helium-medium\tGemini Helium (Medium)")[0].hears);
    }
}
