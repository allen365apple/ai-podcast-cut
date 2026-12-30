// 最後更新：2026-12-30 20:11（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6；T3 Code）
// 修改摘要：補測試：剛開始忙就不做對話和快問；停止、中斷、逾時都不留下程序
use super::*;
use axum::extract::State as Ax;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post;
use axum::{Json, Router};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

const KEY: &str = "0123456789abcdef";

fn task(purpose: &str, lane: &str) -> Value {
    json!({ "key": KEY, "lane": lane, "purpose": purpose, "system": "規則", "prompt": "題目", "images": [], "schema": { "type": "object" }, "web": false })
}

fn chat(key: &str) -> Value {
    let v = with(task("chat", "chat"), "pick", json!({ "engine": "claude", "model": "m1", "effort": "low" }));
    with(with(v, "key", json!(key)), "web", json!(true))
}

fn read(v: Value) -> Option<Task> {
    serde_json::from_value::<Task>(v).ok().filter(|t| t.check())
}

fn with(mut v: Value, k: &str, x: Value) -> Value {
    v[k] = x;
    v
}

#[test]
fn link_must_be_https_with_a_code() {
    let (u, code) = parse_link(" https://studio.example.com/connect?x=1#abc_DEF-123 ").unwrap();
    assert_eq!((u.as_str(), code.as_str()), ("https://studio.example.com/", "abc_DEF-123"));
    for bad in ["http://studio.example.com/#abcdefgh1", "https://studio.example.com/", "https://studio.example.com/#短", "https://a:b@studio.example.com/#abcdefgh1", "file:///etc/hosts#abcdefgh1", "abcdefgh1", ""] {
        assert!(parse_link(bad).is_none(), "{bad}");
    }
}

#[test]
fn only_known_work_is_accepted() {
    assert!(read(task("generate", "write")).is_some());
    assert!(read(task("split_title", "quick")).is_some());
    assert!(read(task("keywords", "quick")).is_some());
    assert!(read(with(task("mention_links", "write"), "web", json!(true))).is_some());
    // 不認得的種類、走錯線、不該上網的要上網
    assert!(read(task("run_command", "write")).is_none());
    assert!(read(task("generate", "quick")).is_none());
    assert!(read(with(task("generate", "write"), "web", json!(true))).is_none());
    // 編號會進到回報裡，圖片格式會變成副檔名：只收認得的樣子
    assert!(read(with(task("generate", "write"), "key", json!("../../etc/passwd"))).is_none());
    assert!(read(with(task("cover_check", "write"), "images", json!([{ "mime": "../x", "data": "" }]))).is_none());
    assert!(read(with(task("generate", "write"), "schema", json!("--dangerously-skip-permissions"))).is_none());
    assert!(read(with(task("generate", "write"), "prompt", json!("字".repeat(MAX_TEXT)))).is_none());
    assert!(read(with(task("generate", "write"), "prompt", json!(" "))).is_none());
}

#[test]
fn only_chat_may_pick_a_model() {
    assert!(read(chat(KEY)).is_some());
    assert!(read(task("chat", "chat")).is_none());
    assert!(read(with(chat(KEY), "lane", json!("quick"))).is_none());
    assert!(read(with(task("generate", "write"), "pick", chat(KEY)["pick"].clone())).is_none());

    let m = |id: &str, efforts: &[&str]| Model { id: id.into(), name: id.into(), efforts: efforts.iter().map(|e| e.to_string()).collect(), default_effort: None };
    let e = |id, problem, models| Engine { id, name: id, problem, limits: Vec::new(), models };
    let menu = ChatMenu { engines: vec![e("claude", None, vec![m("m1", &["low"]), m("plain", &[])]), e("codex", Some(Problem::Login), vec![m("g1", &["low"])])], now: Pick::default() };
    let ok = |engine: &str, model: &str, effort: &str| menu.allows(&Pick { engine: engine.into(), model: model.into(), effort: effort.into() });
    assert!(ok("claude", "m1", "low") && ok("claude", "plain", ""));
    // 不在清單、沒有那個強度、那一家沒登入，都不收
    for (a, b, c) in [("claude", "--dangerously-skip-permissions", "low"), ("claude", "m1", "max"), ("claude", "m1", ""), ("claude", "g1", "low"), ("codex", "g1", "low"), ("sh", "m1", "low"), ("", "", "")] {
        assert!(!ok(a, b, c), "{a} {b} {c}");
    }
}

#[test]
fn claude_models_are_the_ones_on_the_menu() {
    let ts = include_str!("../../src/llm/models.ts");
    let list = ts.split("const CLAUDE: AiModel[] = [").nth(1).unwrap().split("];").next().unwrap();
    let ours: Vec<String> = CLAUDE_MODELS.iter().map(|(id, name)| format!("all(\"{id}\", \"{name}\"),")).collect();
    assert_eq!(list.lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>(), ours);
    assert_eq!((claude_id("opus"), claude_id("claude-haiku-5-5"), claude_id("沒聽過")), ("claude-opus-5-6".into(), "claude-haiku-5-5".into(), "claude-opus-5-6".into()));
}

#[test]
fn reads_what_claude_has_written_so_far() {
    let ev = |v: Value| json!({ "type": "stream_event", "event": v }).to_string();
    let start = |i: u32, name: &str| ev(json!({ "type": "content_block_start", "index": i, "content_block": { "type": "tool_use", "name": name } }));
    let more = |i: u32, s: &str| ev(json!({ "type": "content_block_delta", "index": i, "delta": { "type": "input_json_delta", "partial_json": s } }));
    let mut d = ClaudeDraft::default();
    assert!(!d.read("不是 JSON") && !d.read(&json!({ "type": "assistant" }).to_string()));
    // 找資料時打的關鍵字不是答案
    assert!(d.read(&start(0, "WebSearch")) && !d.read(&more(0, "{\"query\"")));
    assert_eq!(d.now, Partial { text: String::new(), searching: true });
    assert!(d.read(&start(1, "StructuredOutput")) && d.read(&more(1, "{\"reply\":\"好")) && d.read(&more(1, "的")));
    assert_eq!(d.now, Partial { text: "{\"reply\":\"好的".into(), searching: false });
    // 重寫一次就從頭來
    assert!(d.read(&start(0, "StructuredOutput")));
    assert_eq!(d.now.text, "");
}

#[test]
fn claude_runs_locked() {
    let args = |web: bool| claude_args(&read(with(task(if web { "mention_links" } else { "generate" }, "write"), "web", json!(web))).unwrap(), "opus", "high");
    let after = |a: &[String], k: &str| a.iter().position(|x| x == k).map(|i| a[i + 1].clone());
    assert_eq!(after(&args(false), "--tools").as_deref(), Some(""));
    assert_eq!(after(&args(true), "--tools").as_deref(), Some("WebSearch"));
    for a in [args(false), args(true)] {
        for must in &agent::CHAT_LOCKDOWN[2..] {
            assert!(a.iter().any(|x| x == must), "{must}");
        }
        assert_eq!(after(&a, "--setting-sources").as_deref(), Some(""));
        assert_eq!(after(&a, "--permission-mode").as_deref(), Some("dontAsk"));
        // 題目和規則不能出現在參數裡
        assert!(!a.iter().any(|x| x.contains("題目") || x.contains("規則")));
    }
}

#[test]
fn api_keys_never_reach_the_ai() {
    let mut c = proc::cmd("x");
    c.env("ANTHROPIC_API_KEY", "k");
    only_subscription(&mut c);
    let names: Vec<_> = c.as_std().get_envs().filter(|(_, v)| v.is_some()).map(|(k, _)| k.to_string_lossy().into_owned()).collect();
    assert!(names.contains(&"PATH".to_string()));
    assert!(names.iter().all(|n| KEEP_ENV.contains(&n.as_str()) || n == NO_ATTACHMENTS.0));
    assert!(!KEEP_ENV.iter().any(|k| k.contains("KEY") || k.contains("TOKEN") || k.contains("BASE_URL")));
}

#[tokio::test]
async fn file_paths_in_the_question_are_never_opened() {
    // 真的開一個程式來看它收到什麼：中間包了 nice 也要帶得到
    if cfg!(windows) {
        return;
    }
    let dir = Scratch::new().unwrap();
    let mut lines = 0;
    let got = run(proc::cmd("/usr/bin/env"), &dir.0, String::new(), Duration::from_secs(20), |_| lines += 1).await.unwrap();
    assert_eq!(lines, got.stdout.lines().count());
    assert!(got.stdout.lines().any(|l| l == "CLAUDE_CODE_DISABLE_ATTACHMENTS=1"));
}

#[test]
fn old_claude_is_not_used() {
    for ok in ["2.1.358 (Claude Code)", "2.1.400", "2.2.0 (Claude Code)", "3.0.1"] {
        assert!(claude_new_enough(ok), "{ok}");
    }
    for bad in ["2.1.357 (Claude Code)", "2.0.999", "1.9.9", "2.1", "", "Claude Code"] {
        assert!(!claude_new_enough(bad), "{bad}");
    }
}

#[test]
fn personal_codex_rules_do_not_get_into_the_answer() {
    let home = Scratch::new().unwrap();
    assert!(codex_rule_lines(&home.0).is_empty());
    std::fs::write(home.0.join("AGENTS.md"), "# 規則\n- 用繁體中文\n- 每次改檔案都要先備份到指定的資料夾裡面\n").unwrap();
    std::fs::write(home.0.join("AGENTS.override.md"), "1. 回報一律先講結果再講細節不要用縮寫\n").unwrap();
    let rules = codex_rule_lines(&home.0);
    assert_eq!(rules, ["回報一律先講結果再講細節不要用縮寫", "每次改檔案都要先備份到指定的資料夾裡面"]);
    // 讀不到（這裡是資料夾）不影響工作
    let odd = Scratch::new().unwrap();
    std::fs::create_dir(odd.0.join("AGENTS.md")).unwrap();
    assert!(codex_rule_lines(&odd.0).is_empty());

    let say = |text: &str| json!({ "titles": [{ "text": "搬家" }], "intro": text }).to_string();
    assert!(!leaked(&say("用繁體中文聊搬家，最後更新了三次清單。"), "題目", &rules));
    assert!(leaked(&say("最後更新：2026-01-01\n這集聊搬家"), "題目", &rules));
    assert!(leaked(&say("每次改檔案都要先備份到指定的資料夾裡面"), "題目", &rules));
    assert!(leaked("修改摘要：寫好了", "題目", &[]));
    // 逐字稿裡本來就有的話不算
    assert!(!leaked(&say("修改摘要：今天的主題"), "他說「修改摘要：」很重要", &rules));
    // 題目帶著寫作規則檔的標記，答案照抄一份標記還是要抓到
    let asked = "最後更新：2026-01-01\n誰幫忙的：某個 AI\n修改摘要：改了標題規則";
    assert!(leaked(&say("最後更新：2026-01-02\n誰幫忙的：某個 AI\n這集聊搬家"), asked, &rules));
    assert!(!leaked(&say("這集聊搬家"), asked, &rules));
}

fn ran(lines: &[Value]) -> Ran {
    Ran { ok: true, stdout: lines.iter().map(|l| l.to_string()).collect::<Vec<_>>().join("\n"), stderr: String::new() }
}

#[test]
fn claude_answer_and_quota() {
    let init = json!({ "type": "system", "subtype": "init", "apiKeySource": "none" });
    let limit = |status: &str| {
        json!({ "type": "rate_limit_event", "rate_limit_info": { "status": status, "resetsAt": 99.0,
            "unifiedWindows": { "five_hour": { "utilization": 0.25, "resetsAt": 50.0 }, "seven_day": { "utilization": 0.5 } } } })
    };
    let done = json!({ "type": "result", "is_error": false, "structured_output": { "a": 1 }, "usage": { "input_tokens": 3, "cache_read_input_tokens": 4, "output_tokens": 5 },
        "modelUsage": { "small": { "outputTokens": 1 }, "big": { "outputTokens": 9 } } });
    let mut q = Vec::new();
    let a = claude_answer(&ran(&[init.clone(), limit("allowed"), done.clone()]), &mut q).unwrap();
    assert_eq!((a.text.as_str(), a.model.as_str(), a.usage), (r#"{"a":1}"#, "big", Usage { input: 7, output: 5 }));
    assert_eq!((q.len(), q[0].used, q[1].resets_at), (2, 0.25, None));

    let failed = json!({ "type": "result", "is_error": true, "result": "nope" });
    let f = claude_answer(&ran(&[init, limit("rejected"), failed]), &mut q).unwrap_err();
    assert_eq!((f.kind, f.resets_at), (FailKind::Limit, Some(99.0)));
    // 用的是 API 金鑰：就算做完了也不收
    let paid = json!({ "type": "system", "subtype": "init", "apiKeySource": "ANTHROPIC_API_KEY" });
    assert_eq!(claude_answer(&ran(&[paid, done]), &mut q).unwrap_err().kind, FailKind::Login);
}

#[test]
fn codex_answer_is_dropped_if_it_used_other_tools() {
    let end = json!({ "type": "turn.completed", "usage": { "input_tokens": 8, "output_tokens": 2 } });
    let said = json!({ "type": "item.completed", "item": { "type": "agent_message" } });
    let item = |v: Value| json!({ "type": "item.completed", "item": v });
    assert_eq!(codex_answer(&ran(&[said, end.clone()]), "{}", "", false).unwrap().usage, Usage { input: 8, output: 2 });
    for bad in ["command_execution", "file_change", "mcp_tool_call", "tool_call", "something_new", ""] {
        for web in [false, true] {
            assert_eq!(codex_answer(&ran(&[item(json!({ "type": bad, "tool": "other" })), end.clone()]), "{}", "", web).unwrap_err().kind, FailKind::Failed, "{bad}");
        }
    }
    // 搜尋只有找連結時可以
    for search in [json!({ "type": "web_search" }), json!({ "type": "tool_call", "tool": "exec" })] {
        assert!(codex_answer(&ran(&[item(search.clone()), end.clone()]), "{}", "", true).is_ok());
        assert!(codex_answer(&ran(&[item(search), end.clone()]), "{}", "", false).is_err());
    }
}

#[test]
fn chatgpt_schema_closes_every_object() {
    let s = strict(&json!({ "type": "object", "properties": { "a": { "type": "array", "items": { "type": "object" } } }, "required": ["a"] }));
    assert_eq!(s["additionalProperties"], false);
    assert_eq!(s["properties"]["a"]["items"]["additionalProperties"], false);
    assert!(s["properties"].get("additionalProperties").is_none());
}

#[test]
fn optional_fields_are_listed_but_may_be_empty() {
    let s = strict(&json!({ "type": "object", "properties": { "a": { "type": "string" }, "b": { "type": "object", "properties": { "c": { "type": "number" } } } }, "required": ["a"] }));
    let mut must: Vec<&str> = s["required"].as_array().unwrap().iter().filter_map(|k| k.as_str()).collect();
    must.sort_unstable();
    assert_eq!(must, ["a", "b"]);
    assert_eq!(s["properties"]["a"], json!({ "type": "string" }));
    assert_eq!(s["properties"]["b"]["anyOf"][1], json!({ "type": "null" }));
    let inner = &s["properties"]["b"]["anyOf"][0];
    assert_eq!((&inner["required"], &inner["additionalProperties"]), (&json!(["c"]), &json!(false)));
}

#[test]
fn empty_fields_are_dropped_from_the_answer() {
    let got: Value = serde_json::from_str(&without_nulls(r#"{"a":"x","b":null,"c":[{"d":null,"e":0}]}"#)).unwrap();
    assert_eq!(got, json!({ "a": "x", "c": [{ "e": 0 }] }));
    assert_eq!(without_nulls("不是 JSON"), "不是 JSON");
}

#[test]
fn only_a_subscription_login_counts() {
    assert_eq!(claude_plan(r#"{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"pro"}"#).as_deref(), Some("pro"));
    for bad in [r#"{"loggedIn":true,"authMethod":"api_key"}"#, r#"{"loggedIn":false,"authMethod":"claude.ai","subscriptionType":"pro"}"#, r#"{"loggedIn":true,"authMethod":"claude.ai"}"#, ""] {
        assert!(claude_plan(bad).is_none(), "{bad}");
    }
}

#[test]
fn errors_become_reasons() {
    assert_eq!(why("You've hit your limit · resets 3pm").kind, FailKind::Limit);
    assert_eq!(why("Not logged in · Please run /login").kind, FailKind::Login);
    // 原文可能有這台電腦的路徑，不能送出去
    let f = why("boom at /Users/someone/secret.txt");
    assert_eq!((f.kind, f.message.as_str()), (FailKind::Failed, "AI 程式沒做完"));
}

#[test]
fn scratch_folder_is_gone_when_dropped() {
    let s = Scratch::new().unwrap();
    let p = s.0.clone();
    std::fs::write(p.join("system.txt"), "x").unwrap();
    drop(s);
    assert!(!p.exists());
}

// ---- 整條走一遍：假工作台、假 AI ----

#[derive(Default)]
struct Site {
    tasks: Mutex<Vec<Value>>,
    polls: Mutex<Vec<Value>>,
    results: Mutex<Vec<Value>>,
    partials: Mutex<Vec<Value>>,
    /// 網頁按了停止：從報到告訴它，或從收半成品時告訴它。
    stop: Mutex<Vec<String>>,
    stop_partial: AtomicBool,
    gone: AtomicBool,
    /// 前幾次收答案時假裝網路壞掉。
    drop_results: Mutex<u32>,
}

async fn poll(Ax(s): Ax<Arc<Site>>, h: HeaderMap, Json(b): Json<Value>) -> (StatusCode, Json<Value>) {
    if s.gone.load(SeqCst) || h.get("authorization").and_then(|a| a.to_str().ok()) != Some("Bearer ec_test") {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "失效" })));
    }
    let open = b["lanes"].as_array().is_some_and(|l| !l.is_empty());
    s.polls.lock().push(b);
    let tasks = if open { std::mem::take(&mut *s.tasks.lock()) } else { Vec::new() };
    if tasks.is_empty() {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    (StatusCode::OK, Json(json!({ "tasks": tasks, "stop": *s.stop.lock() })))
}

async fn partial(Ax(s): Ax<Arc<Site>>, Json(b): Json<Value>) -> Json<Value> {
    s.partials.lock().push(b);
    Json(json!({ "stop": s.stop_partial.load(SeqCst) }))
}

async fn result(Ax(s): Ax<Arc<Site>>, Json(b): Json<Value>) -> (StatusCode, Json<Value>) {
    let mut left = s.drop_results.lock();
    if *left > 0 {
        *left -= 1;
        return (StatusCode::BAD_GATEWAY, Json(json!({})));
    }
    s.results.lock().push(b);
    (StatusCode::OK, Json(json!({ "ok": true })))
}

#[derive(Default)]
struct Fake {
    busy: AtomicBool,
    slow: AtomicBool,
    dropped: Arc<AtomicBool>,
    /// 真的開程式來做（外面一層、裡面一層），兩個的編號寫在這個資料夾。
    #[cfg(unix)]
    real: Option<Scratch>,
}

struct Flag(Arc<AtomicBool>);
impl Drop for Flag {
    fn drop(&mut self) {
        self.0.store(true, SeqCst);
    }
}

impl Desk for Fake {
    fn busy(&self) -> bool {
        self.busy.load(SeqCst)
    }
    async fn health(&self) -> Health {
        Health { engine: "假", ..Default::default() }
    }
    fn quotas(&self) -> Vec<Quota> {
        Vec::new()
    }
    async fn menu(&self) -> ChatMenu {
        let models = vec![Model { id: "m1".into(), name: "假".into(), efforts: vec!["low".into()], default_effort: None }];
        ChatMenu { engines: vec![Engine { id: "claude", name: "假", problem: None, limits: Vec::new(), models }], now: Pick::default() }
    }
    async fn answer(&self, t: Task, tell: Tell) -> Result<Answer, Fail> {
        let _flag = Flag(self.dropped.clone());
        tell.send_replace(Partial { text: "寫到一半".into(), searching: false });
        #[cfg(unix)]
        if let Some(dir) = &self.real {
            run(leash::tests::two_layers(&dir.0.join("pids")), &dir.0, String::new(), t.lane.timeout(), |_| {}).await?;
        }
        if self.slow.load(SeqCst) {
            tokio::time::sleep(Duration::from_secs(600)).await;
        }
        Ok(Answer { text: format!("答：{}", t.prompt), model: "假".into(), usage: Usage::default(), searched: false })
    }
}

struct Rig {
    site: Arc<Site>,
    desk: Arc<Fake>,
    view: Arc<Mutex<View>>,
    task: tokio::task::JoinHandle<()>,
}

async fn rig(tasks: Vec<Value>, desk: Fake) -> Rig {
    let site = Arc::new(Site { tasks: Mutex::new(tasks), ..Default::default() });
    let app = Router::new().route("/api/connector/poll", post(poll)).route("/api/connector/result", post(result)).route("/api/connector/partial", post(partial)).with_state(site.clone());
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = Url::parse(&format!("http://{}/", l.local_addr().unwrap())).unwrap();
    tokio::spawn(async move { axum::serve(l, app).await });
    let (desk, view) = (Arc::new(desk), Arc::new(Mutex::new(View::default())));
    let api = Arc::new(Api::new(base, "ec_test".into()).unwrap());
    let task = tokio::spawn(serve(api, desk.clone(), view.clone(), Duration::from_millis(20)));
    Rig { site, desk, view, task }
}

async fn until(what: &str, f: impl Fn() -> bool) {
    for _ in 0..500 {
        if f() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("等不到：{what}");
}

#[tokio::test]
async fn does_the_work_and_sends_it_back() {
    let r = rig(vec![task("generate", "write")], Fake::default()).await;
    until("送回答案", || !r.site.results.lock().is_empty()).await;
    let got = r.site.results.lock()[0].clone();
    assert_eq!((got["key"].as_str(), got["text"].as_str()), (Some(KEY), Some("答：題目")));
    until("做完", || r.view.lock().working.is_empty()).await;
    assert_eq!(r.view.lock().phase, Phase::Online);
    r.task.abort();
}

#[tokio::test]
async fn keeps_trying_until_the_answer_arrives() {
    let r = rig(vec![], Fake::default()).await;
    *r.site.drop_results.lock() = 1;
    r.site.tasks.lock().push(task("generate", "write"));
    until("第二次送到", || !r.site.results.lock().is_empty()).await;
    assert_eq!(*r.site.drop_results.lock(), 0);
    r.task.abort();
}

#[tokio::test]
async fn unknown_work_is_refused_without_asking_ai() {
    let r = rig(vec![task("run_command", "write")], Fake::default()).await;
    until("回報不做", || !r.site.results.lock().is_empty()).await;
    assert_eq!(r.site.results.lock()[0]["error"]["kind"], "failed");
    assert!(!r.desk.dropped.load(SeqCst));
    r.task.abort();
}

#[tokio::test]
async fn takes_nothing_while_the_editor_is_busy() {
    let r = rig(vec![task("generate", "write")], Fake { busy: AtomicBool::new(true), ..Default::default() }).await;
    until("報到三次", || r.site.polls.lock().len() >= 3).await;
    assert!(r.site.results.lock().is_empty());
    assert!(r.site.polls.lock().iter().all(|p| p["lanes"] == json!([]) && p["status"]["problem"] == "busy" && p["status"]["ready"] == false));
    r.desk.busy.store(false, SeqCst);
    until("忙完接著做", || !r.site.results.lock().is_empty()).await;
    r.task.abort();
}

#[tokio::test]
async fn one_long_job_at_a_time_and_says_what_it_holds() {
    let r = rig(vec![task("generate", "write")], Fake { slow: AtomicBool::new(true), ..Default::default() }).await;
    until("回報手上的工作", || r.site.polls.lock().iter().any(|p| p["running"] == json!([KEY]))).await;
    let held = r.site.polls.lock().iter().find(|p| p["running"] == json!([KEY])).cloned().unwrap();
    assert_eq!(held["lanes"], json!(["quick", "chat"]));
    assert_eq!(r.view.lock().working, ["generate"]);
    r.task.abort();
}

#[tokio::test]
async fn chat_shows_the_draft_and_keeps_a_seat_for_the_next_one() {
    let slow = Fake { slow: AtomicBool::new(true), ..Default::default() };
    let r = rig(vec![chat("c0a7000000000001"), chat("c0a7000000000002"), task("generate", "write")], slow).await;
    until("三件一起做", || r.view.lock().working.len() == 3).await;
    until("送半成品", || r.site.partials.lock().len() >= 2).await;
    // 只有對話會送半成品
    assert!(r.site.partials.lock().iter().all(|p| p["key"].as_str().unwrap().starts_with("c0a7") && p["text"] == "寫到一半"));
    until("兩個位子都坐滿", || r.site.polls.lock().last().unwrap()["lanes"] == json!(["quick"])).await;
    let p = r.site.polls.lock().last().unwrap().clone();
    assert_eq!((&p["status"]["chat"]["engines"][0]["models"][0]["id"], &p["status"]["chat"]["problem"]), (&json!("m1"), &Value::Null));
    r.task.abort();
}

#[tokio::test]
async fn stop_on_the_page_stops_the_ai() {
    for by_poll in [true, false] {
        let slow = Fake { slow: AtomicBool::new(true), ..Default::default() };
        let r = rig(vec![], slow).await;
        r.site.stop_partial.store(!by_poll, SeqCst);
        r.site.tasks.lock().push(chat(KEY));
        until("開始寫", || !r.site.partials.lock().is_empty()).await;
        if by_poll {
            r.site.stop.lock().push(KEY.into());
        }
        until("AI 停了", || r.desk.dropped.load(SeqCst)).await;
        until("位子空出來", || r.view.lock().working.is_empty()).await;
        assert!(r.site.results.lock().is_empty());
        r.task.abort();
    }
}

#[tokio::test]
async fn disconnecting_stops_the_ai() {
    let r = rig(vec![task("generate", "write")], Fake { slow: AtomicBool::new(true), ..Default::default() }).await;
    until("開始做", || !r.view.lock().working.is_empty()).await;
    r.task.abort();
    until("AI 停了", || r.desk.dropped.load(SeqCst)).await;
}

#[tokio::test]
async fn stops_when_the_site_revokes_it() {
    let r = rig(vec![], Fake::default()).await;
    until("連上", || r.view.lock().phase == Phase::Online).await;
    r.site.gone.store(true, SeqCst);
    until("知道被解除", || r.view.lock().phase == Phase::Revoked).await;
    until("不再連", || r.task.is_finished()).await;
}

#[tokio::test]
async fn a_firewall_page_does_not_throw_the_link_away() {
    let app = Router::new().route("/api/connector/poll", post(|| async { (StatusCode::FORBIDDEN, "<html>") }));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = Url::parse(&format!("http://{}/", l.local_addr().unwrap())).unwrap();
    tokio::spawn(async move { axum::serve(l, app).await });
    assert_eq!(Api::new(base, "ec_x".into()).unwrap().post("poll", &json!({})).await, Err(NetError::Offline));
}

async fn site_that_says(status: StatusCode, body: Value) -> (Url, Arc<Mutex<Vec<Value>>>) {
    let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
    let keep = seen.clone();
    let app = Router::new().route(
        "/api/connector/handoff",
        post(move |Json(b): Json<Value>| async move {
            keep.lock().push(b);
            (status, Json(body))
        }),
    );
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = Url::parse(&format!("http://{}/", l.local_addr().unwrap())).unwrap();
    tokio::spawn(async move { axum::serve(l, app).await });
    (base, seen)
}

#[tokio::test]
async fn hands_an_episode_over_and_says_where_to_look() {
    let (base, seen) = site_that_says(StatusCode::OK, json!({ "id": "abc_DEF-123" })).await;
    let api = Api::new(base.clone(), "ec_x".into()).unwrap();
    assert_eq!(hand_over(&api, &json!({ "srt": "字幕" })).await, Ok(format!("{base}?from=abc_DEF-123")));
    assert_eq!(seen.lock()[0]["srt"], "字幕");
}

#[tokio::test]
async fn a_strange_id_never_becomes_a_url() {
    for id in ["a&b=cdefgh", "../../../x", "", "https://evil.example"] {
        let (base, _) = site_that_says(StatusCode::OK, json!({ "id": id })).await;
        assert!(matches!(hand_over(&Api::new(base, "ec_x".into()).unwrap(), &json!({})).await, Err(NetError::Refused(_))), "{id}");
    }
}

#[tokio::test]
async fn passes_on_why_an_episode_was_refused() {
    let (base, _) = site_that_says(StatusCode::BAD_REQUEST, json!({ "error": "集數太長了。" })).await;
    assert_eq!(hand_over(&Api::new(base, "ec_x".into()).unwrap(), &json!({})).await, Err(NetError::Refused("集數太長了。".into())));
}

/// 一直馬上回同一批內容的工作台。回傳被問了幾次、收到幾次回報。
async fn site_that_rushes(tasks: Value) -> (Url, Arc<Mutex<(usize, usize)>>) {
    let n: Arc<Mutex<(usize, usize)>> = Arc::default();
    let (a, b) = (n.clone(), n.clone());
    let app = Router::new()
        .route(
            "/api/connector/poll",
            post(move || async move {
                a.lock().0 += 1;
                Json(json!({ "tasks": tasks }))
            }),
        )
        .route(
            "/api/connector/result",
            post(move || async move {
                b.lock().1 += 1;
                Json(json!({ "ok": true }))
            }),
        );
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = Url::parse(&format!("http://{}/", l.local_addr().unwrap())).unwrap();
    tokio::spawn(async move { axum::serve(l, app).await });
    (base, n)
}

#[tokio::test]
async fn a_rushing_site_cannot_make_it_spin() {
    // 沒有工作、或一大串不認得的工作，都一樣要隔一下再問，而且一次只看前面幾件
    for tasks in [json!([]), Value::Array(vec![task("run_command", "write"); 50])] {
        let (base, n) = site_that_rushes(tasks.clone()).await;
        let api = Arc::new(Api::new(base, "ec_test".into()).unwrap());
        let t = tokio::spawn(serve(api, Arc::new(Fake::default()), Arc::default(), Duration::from_secs(2)));
        tokio::time::sleep(Duration::from_millis(500)).await;
        t.abort();
        let (polls, results) = *n.lock();
        assert!((1..=3).contains(&polls), "問了 {polls} 次");
        assert!(results <= polls * MAX_TASKS, "回報了 {results} 次");
    }
}

// ---- 等的時候按了中斷 ----

fn some_api() -> Arc<Api> {
    Arc::new(Api::new(Url::parse("https://studio.example.com/").unwrap(), "ec_test".into()).unwrap())
}

#[tokio::test]
async fn disconnecting_while_waiting_does_not_connect_again() {
    let link = Link::default();
    // 剪輯台剛打開，還在等鑰匙圈
    let turn = link.turn();
    assert!(link.show_if(turn, View::connecting(&some_api().base)));
    link.stop(View::default());
    // 等到了，可是使用者已經按了中斷
    assert!(!link.begin(turn, some_api(), |_, _| panic!("不該開始")));
    assert!(!link.show_if(turn, View { phase: Phase::Revoked, ..Default::default() }));
    assert!(link.stop_if(turn, View::connecting(&some_api().base)).is_none());
    assert_eq!(link.view(), View::default());
    assert!(link.api().is_none());
}

#[tokio::test]
async fn an_old_link_cannot_change_what_the_new_one_shows() {
    let link = Link::default();
    let mut old = None;
    let mut keep = |v: Arc<Mutex<View>>| {
        old = Some(v);
        tauri::async_runtime::spawn(std::future::pending())
    };
    assert!(link.begin(link.turn(), some_api(), |_, v| keep(v)));
    assert_eq!(link.view().phase, Phase::Connecting);
    assert!(link.api().is_some());
    link.stop(View::default());
    old.unwrap().lock().phase = Phase::Online;
    assert_eq!(link.view(), View::default());
}

/// 報到要等很久，等的時候使用者按了輸出，網頁剛好送來一句話。
#[tokio::test]
async fn a_chat_that_arrives_after_an_export_started_is_not_done() {
    busy_when_it_arrives("chat", chat(KEY)).await;
}

#[tokio::test]
async fn a_quick_question_that_arrives_after_an_export_started_is_not_done() {
    busy_when_it_arrives("quick", task("keywords", "quick")).await;
}

async fn busy_when_it_arrives(lane: &'static str, work: Value) {
    let desk = Arc::new(Fake::default());
    let partials: Arc<Mutex<usize>> = Arc::default();
    let results: Arc<Mutex<Vec<Value>>> = Arc::default();
    let (d, p, r) = (desk.clone(), partials.clone(), results.clone());
    let app = Router::new()
        .route(
            "/api/connector/poll",
            post(move |Json(b): Json<Value>| async move {
                let open = b["lanes"].as_array().is_some_and(|l| l.contains(&json!(lane)));
                if open {
                    d.busy.store(true, SeqCst);
                }
                Json(json!({ "tasks": if open { vec![work.clone()] } else { vec![] } }))
            }),
        )
        .route("/api/connector/partial", post(move || async move { *p.lock() += 1; Json(json!({})) }))
        .route("/api/connector/result", post(move |Json(b): Json<Value>| async move { r.lock().push(b); Json(json!({ "ok": true })) }));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = Url::parse(&format!("http://{}/", l.local_addr().unwrap())).unwrap();
    tokio::spawn(async move { axum::serve(l, app).await });
    let api = Arc::new(Api::new(base, "ec_test".into()).unwrap());
    let t = tokio::spawn(serve(api, desk.clone(), Arc::default(), Duration::from_millis(20)));
    until("有回報", || !results.lock().is_empty()).await;
    t.abort();
    assert!(results.lock()[0].get("text").is_none(), "輸出中還是做了：{:?}", results.lock()[0]);
    assert_eq!(results.lock()[0]["error"], json!({ "kind": "failed", "message": "剪輯台正在忙" }));
    assert_eq!((*partials.lock(), desk.dropped.load(SeqCst)), (0, false), "AI 被叫起來了");
}

// ---- 真的開程式：外面一層、裡面一層，像 npm 裝的 codex。怎麼停都不能留下程序 ----

#[cfg(unix)]
async fn rig_with_programs(work: Value) -> (Rig, Vec<String>) {
    let dir = Scratch::new().unwrap();
    let pids = dir.0.join("pids");
    let r = rig(vec![work], Fake { real: Some(dir), ..Default::default() }).await;
    let ai = leash::tests::started(&pids).await;
    (r, ai)
}

#[cfg(unix)]
#[tokio::test]
async fn stopping_leaves_no_program_behind() {
    let (r, ai) = rig_with_programs(chat(KEY)).await;
    r.site.stop.lock().push(KEY.into());
    assert!(leash::tests::all_gone(&ai).await, "按停止之後還有程式在跑");
    r.task.abort();
}

#[cfg(unix)]
#[tokio::test]
async fn disconnecting_leaves_no_program_behind() {
    let (r, ai) = rig_with_programs(task("generate", "write")).await;
    r.task.abort();
    assert!(leash::tests::all_gone(&ai).await, "中斷連接之後還有程式在跑");
}

#[cfg(unix)]
#[tokio::test]
async fn running_out_of_time_leaves_no_program_behind() {
    let dir = Scratch::new().unwrap();
    let pids = dir.0.join("pids");
    let (r, ai) = tokio::join!(run(leash::tests::two_layers(&pids), &dir.0, String::new(), Duration::from_secs(2), |_| {}), leash::tests::started(&pids));
    assert_eq!(r.err().unwrap().message, "AI 太久沒有回應");
    assert!(leash::tests::all_gone(&ai).await, "逾時之後還有程式在跑");
}
