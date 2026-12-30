// 最後更新：2026-12-30 16:55（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6；T3 Code）
// 修改摘要：新建。連接上架工作台的測試：用本機的假工作台和假 AI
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
    assert!(names.iter().all(|n| KEEP_ENV.contains(&n.as_str())));
    assert!(!KEEP_ENV.iter().any(|k| k.contains("KEY") || k.contains("TOKEN") || k.contains("BASE_URL")));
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
fn codex_answer_is_dropped_if_it_touched_the_computer() {
    let end = json!({ "type": "turn.completed", "usage": { "input_tokens": 8, "output_tokens": 2 } });
    assert_eq!(codex_answer(&ran(&[end.clone()]), "{}", "").unwrap().usage, Usage { input: 8, output: 2 });
    for kind in ["command_execution", "file_change"] {
        let bad = json!({ "type": "item.completed", "item": { "type": kind } });
        assert_eq!(codex_answer(&ran(&[bad, end.clone()]), "{}", "").unwrap_err().kind, FailKind::Failed);
    }
}

#[test]
fn chatgpt_schema_closes_every_object() {
    let s = strict(&json!({ "type": "object", "properties": { "a": { "type": "array", "items": { "type": "object" } } } }));
    assert_eq!(s["additionalProperties"], false);
    assert_eq!(s["properties"]["a"]["items"]["additionalProperties"], false);
    assert!(s["properties"].get("additionalProperties").is_none());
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
    assert_eq!(why("boom").kind, FailKind::Failed);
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
    (StatusCode::OK, Json(json!({ "tasks": tasks })))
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
    async fn answer(&self, t: Task) -> Result<Answer, Fail> {
        let _flag = Flag(self.dropped.clone());
        if self.slow.load(SeqCst) {
            tokio::time::sleep(Duration::from_secs(600)).await;
        }
        Ok(Answer { text: format!("答：{}", t.prompt), model: "假".into(), usage: Usage::default() })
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
    let app = Router::new().route("/api/connector/poll", post(poll)).route("/api/connector/result", post(result)).with_state(site.clone());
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
    assert_eq!(held["lanes"], json!(["quick"]));
    assert_eq!(r.view.lock().working, ["generate"]);
    r.task.abort();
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
