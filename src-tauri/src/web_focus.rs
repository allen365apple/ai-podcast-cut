// 最後更新：2026-12-29 07:40（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：切到這個程式或再點圖示時，回到瀏覽器裡原本那一頁，不多開分頁

//! 瀏覽器版：把人帶回原本那一頁。
//!
//! 這個程式沒有視窗，介面在瀏覽器的分頁裡。⌘Tab 切過來、點 Dock 圖示、再開一次程式，
//! 人要的都是「那一頁」。以前一律叫瀏覽器開網址，所以每次多一頁，原本那頁還會被停用。
//!
//! 現在先在瀏覽器裡找那一頁（AppleScript；第一次 macOS 會問要不要讓這個程式控制瀏覽器），
//! 找到就切過去，瀏覽器裡真的沒有才開新的。沒拿到控制權就退一步：只把瀏覽器叫到前面。
//!
//! 另一件事：這個程式在 ⌘Tab 的清單裡。人從那一頁按 ⌘Tab 想去上一個程式，常常先落在這裡
//! （選過檔之後它就排在第二個），再被帶回那一頁，等於按了沒反應。所以從那一頁切過來的，
//! 直接放他去再前一個程式（`Plan::PassOn`）。
//!
//! 「要不要做、做哪一種」在 `plan`（純函式，有測試）。真的去碰瀏覽器和別的程式的部分
//! 只能在使用者的桌面上驗證，所以盡量薄。
use std::time::Duration;

/// 這個程式剛開的幾秒內被切到前面，是開機動作的一部分，不是人切過來。
const STARTUP_QUIET: Duration = Duration::from_secs(5);
/// 點 Dock 圖示會同時「切到前面」又「再開一次」：後者會處理，前者不用重複。
const REOPEN_NEAR: Duration = Duration::from_millis(900);
/// 那一頁在這麼短的時間內才失去焦點，表示人是從那一頁切過來的。
const JUST_LEFT: Duration = Duration::from_millis(1200);
/// 第一次要等人按「允許」。
#[cfg(target_os = "macos")]
const CONSENT_WAIT: Duration = Duration::from_secs(45);
/// 分頁被別頁接手之後，標題前面加的記號（src/web/bridge.ts 的 PAUSED_MARK）。
pub const PAUSED_MARK: &str = "⏸";

/// 為什麼要把那一頁叫到前面。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trigger {
    /// 程式剛開。
    Startup,
    /// 點 Dock 圖示，或程式開著又開一次。
    Reopen,
    /// 被切到最前面（⌘Tab）。
    Activate,
    /// 選檔視窗關了。
    PanelClosed,
}

/// 做決定時知道的事。
#[derive(Clone, Copy, Debug)]
pub struct Facts {
    pub trigger: Trigger,
    /// 「切過來就帶回那一頁」有沒有開（設定資料夾放一個 `web-no-follow` 檔就是關）。
    pub follow: bool,
    /// 選檔視窗開著：人要的是那個視窗，不能把他帶走。
    pub panel_open: bool,
    pub since_start: Duration,
    /// 多久前點過 Dock 圖示。
    pub reopened: Option<Duration>,
    /// 那一頁多久前失去焦點；還有焦點或不知道就是 None。
    pub left_page: Option<Duration>,
    /// 切過來之前，最前面的是那一頁所在的瀏覽器。
    pub from_browser: bool,
    /// 知道瀏覽器之前在用哪個程式。
    pub earlier_app: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Plan {
    Nothing,
    /// 回到那一頁。may_open：瀏覽器裡真的沒有的話可以開新的。
    Bring { may_open: bool },
    /// 人是從那一頁切過來的：放他去再前一個程式。
    PassOn,
}

pub fn plan(f: &Facts) -> Plan {
    match f.trigger {
        Trigger::Startup => Plan::Bring { may_open: true },
        Trigger::Reopen if f.panel_open => Plan::Nothing,
        Trigger::Reopen => Plan::Bring { may_open: true },
        Trigger::PanelClosed if f.follow => Plan::Bring { may_open: false },
        Trigger::PanelClosed => Plan::Nothing,
        Trigger::Activate => {
            let dock = f.reopened.is_some_and(|d| d < REOPEN_NEAR);
            if !f.follow || f.panel_open || dock || f.since_start < STARTUP_QUIET {
                Plan::Nothing
            } else if f.from_browser && f.earlier_app && f.left_page.is_some_and(|d| d < JUST_LEFT) {
                Plan::PassOn
            } else {
                // 只是被切到前面，不能因此多開一頁
                Plan::Bring { may_open: false }
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Browser {
    Edge,
    Chrome,
    Brave,
    Safari,
    Firefox,
}

impl Browser {
    const ALL: [Browser; 5] = [Browser::Edge, Browser::Chrome, Browser::Brave, Browser::Safari, Browser::Firefox];

    pub fn bundle(self) -> &'static str {
        match self {
            Browser::Edge => "com.microsoft.edgemac",
            Browser::Chrome => "com.google.Chrome",
            Browser::Brave => "com.brave.Browser",
            Browser::Safari => "com.apple.Safari",
            Browser::Firefox => "org.mozilla.firefox",
        }
    }

    /// 存檔用的名字。
    pub fn name(self) -> &'static str {
        match self {
            Browser::Edge => "edge",
            Browser::Chrome => "chrome",
            Browser::Brave => "brave",
            Browser::Safari => "safari",
            Browser::Firefox => "firefox",
        }
    }

    pub fn from_name(s: &str) -> Option<Browser> {
        Self::ALL.into_iter().find(|b| b.name() == s.trim())
    }

    /// 從分頁送來的 User-Agent 認瀏覽器。認不得的（Opera、Vivaldi…）回 None，照舊用開網址的。
    pub fn from_ua(ua: &str) -> Option<Browser> {
        if ua.contains("OPR/") || ua.contains("Vivaldi") {
            None
        } else if ua.contains(" Edg/") {
            Some(Browser::Edge)
        } else if ua.contains(" Firefox/") {
            Some(Browser::Firefox)
        } else if ua.contains(" Chrome/") {
            Some(Browser::Chrome)
        } else if ua.contains(" Safari/") {
            Some(Browser::Safari)
        } else {
            None
        }
    }

    /// 要去哪幾個程式裡找。Brave 的 User-Agent 跟 Chrome 一樣，兩個都找。
    pub fn candidates(self) -> &'static [Browser] {
        match self {
            Browser::Chrome | Browser::Brave => &[Browser::Chrome, Browser::Brave],
            Browser::Edge => &[Browser::Edge],
            Browser::Safari => &[Browser::Safari],
            Browser::Firefox => &[Browser::Firefox],
        }
    }
}

/// 找那一頁的結果。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Found {
    /// 找到，已經切過去。
    Found,
    /// 瀏覽器開著，但裡面沒有那一頁。
    Missing,
    /// 瀏覽器沒開。
    Closed,
    /// 沒有控制瀏覽器的權限（還沒問過、被拒絕、或這個瀏覽器不能這樣控制）。
    Denied,
}

/// 找分頁的 AppleScript。參數：正在用的那一頁的網址（不知道就空字串）、網站開頭、停用記號。
///
/// 優先順序：正在用的那一頁 > 其他沒停用的 > 停用的（至少不多開一頁，人按一下就接回來）。
/// 程式的識別碼要寫死在文字裡：用變數的話 AppleScript 讀不到那個程式的字彙。
/// 一開始的 `count of windows` 不能包在 try 裡：沒有權限要在這裡當場出錯，
/// 否則會被當成「沒有那一頁」而多開一頁。
pub fn tab_script(b: Browser) -> Option<String> {
    // （分頁標題叫什麼、怎麼切分頁、「縮到 Dock」叫什麼）
    let (title, select, minimized) = match b {
        Browser::Edge | Browser::Chrome | Browser::Brave => ("title", "set active tab index to bestTab", "minimized"),
        Browser::Safari => ("name", "set current tab to tab bestTab", "miniaturized"),
        Browser::Firefox => return None,
    };
    let bundle = b.bundle();
    Some(format!(
        r##"on run argv
	set liveUrl to item 1 of argv
	set baseUrl to item 2 of argv
	set mark to item 3 of argv
	if application id "{bundle}" is not running then return "closed"
	tell application id "{bundle}"
		set total to count of windows
		set best to 0
		set bestWin to 0
		set bestTab to 0
		repeat with w in windows
			try
				set urls to URL of tabs of w
				set names to {title} of tabs of w
				repeat with n from 1 to count of urls
					set u to item n of urls
					if u is not missing value and u starts with baseUrl then
						set r to 1
						if (item n of names) does not start with mark then
							set r to 2
							if u is liveUrl or u starts with (liveUrl & "#") then set r to 3
						end if
						if r > best then
							set best to r
							set bestWin to id of w
							set bestTab to n
						end if
					end if
				end repeat
			end try
		end repeat
		if best is 0 then return "missing"
		tell window id bestWin
			{select}
			try
				set {minimized} to false
			end try
			set index to 1
		end tell
		activate
		return "found"
	end tell
end run"##
    ))
}

/// osascript 的結果 → 找到了沒。認不得的錯誤一律當成沒權限：寧可只把瀏覽器叫到前面，也不要多開一頁。
pub fn read_outcome(ok: bool, stdout: &str) -> Found {
    match (ok, stdout.trim()) {
        (true, "found") => Found::Found,
        (true, "missing") => Found::Missing,
        (true, "closed") => Found::Closed,
        _ => Found::Denied,
    }
}

/// 最近被切到前面的程式（不含自己），新的在後面。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct App {
    pub pid: i32,
    pub bundle: Option<String>,
}

const MAX_SEEN: usize = 8;

fn seen() -> &'static parking_lot::Mutex<Vec<App>> {
    static SEEN: std::sync::OnceLock<parking_lot::Mutex<Vec<App>>> = std::sync::OnceLock::new();
    SEEN.get_or_init(Default::default)
}

fn remember_in(list: &mut Vec<App>, app: App) {
    if list.last() == Some(&app) {
        return;
    }
    list.push(app);
    if list.len() > MAX_SEEN {
        list.remove(0);
    }
}

fn is_one_of(app: &App, bundles: &[&str]) -> bool {
    app.bundle.as_deref().is_some_and(|b| bundles.contains(&b))
}

/// 切過來之前是不是在那個瀏覽器；是的話，再前一個不是瀏覽器的程式是誰。
fn earlier_in(list: &[App], browser: &[&str]) -> (bool, Option<i32>) {
    match list.last() {
        Some(last) if is_one_of(last, browser) => (true, list.iter().rev().find(|a| !is_one_of(a, browser)).map(|a| a.pid)),
        _ => (false, None),
    }
}

/// （切過來之前在那個瀏覽器, 再前一個程式的 pid）。
pub fn earlier(b: Browser) -> (bool, Option<i32>) {
    let bundles: Vec<&str> = b.candidates().iter().map(|c| c.bundle()).collect();
    earlier_in(&seen().lock(), &bundles)
}

/// 在瀏覽器裡找那一頁並切過去。
#[cfg(target_os = "macos")]
pub async fn find_tab(b: Browser, live: &str, base: &str) -> Found {
    let Some(script) = tab_script(b) else { return Found::Denied };
    let mut c = crate::proc::cmd("/usr/bin/osascript");
    c.args(["-e", &script, live, base, PAUSED_MARK]).kill_on_drop(true);
    match tokio::time::timeout(CONSENT_WAIT, c.output()).await {
        Ok(Ok(o)) => {
            if !o.status.success() {
                eprintln!("[web] 找分頁（{}）：{}", b.name(), String::from_utf8_lossy(&o.stderr).trim());
            }
            read_outcome(o.status.success(), &String::from_utf8_lossy(&o.stdout))
        }
        _ => Found::Denied,
    }
}

/// 只把瀏覽器叫到前面（不開網址，所以不會多一頁）。
#[cfg(target_os = "macos")]
pub async fn raise(b: Browser) {
    let _ = crate::proc::cmd("/usr/bin/open").args(["-b", b.bundle()]).status().await;
}

/// 把另一個還開著的程式叫到前面。要在主執行緒呼叫。
#[cfg(target_os = "macos")]
pub fn activate(pid: i32) -> bool {
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication};
    NSRunningApplication::runningApplicationWithProcessIdentifier(pid).is_some_and(|a| !a.isTerminated() && a.activateWithOptions(NSApplicationActivationOptions::empty()))
}

/// 開始記「誰被切到前面」，並在自己被切到前面時通知 web.rs。要在主執行緒呼叫，整個程式只叫一次。
#[cfg(target_os = "macos")]
pub fn watch() {
    use block2::RcBlock;
    use objc2_app_kit::{NSApplicationDidBecomeActiveNotification, NSRunningApplication, NSWorkspace, NSWorkspaceDidActivateApplicationNotification};
    use objc2_foundation::{NSNotification, NSNotificationCenter};
    use std::ptr::NonNull;

    let me = NSRunningApplication::currentApplication().processIdentifier();
    let note = move || {
        let Some(app) = NSWorkspace::sharedWorkspace().frontmostApplication() else { return };
        let pid = app.processIdentifier();
        if pid > 0 && pid != me {
            remember_in(&mut seen().lock(), App { pid, bundle: app.bundleIdentifier().map(|s| s.to_string()) });
        }
    };
    // 開程式之前人在用的那一個
    note();
    let front = RcBlock::new(move |_: NonNull<NSNotification>| note());
    let active = RcBlock::new(|_: NonNull<NSNotification>| crate::web::focus(Trigger::Activate));
    // 兩個通知都由主執行緒發出；觀察者要留到程式結束
    unsafe {
        let a = NSWorkspace::sharedWorkspace().notificationCenter().addObserverForName_object_queue_usingBlock(Some(NSWorkspaceDidActivateApplicationNotification), None, None, &front);
        let b = NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(Some(NSApplicationDidBecomeActiveNotification), None, None, &active);
        std::mem::forget((a, b));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MS: fn(u64) -> Duration = Duration::from_millis;

    fn facts(trigger: Trigger) -> Facts {
        Facts { trigger, follow: true, panel_open: false, since_start: MS(60_000), reopened: None, left_page: None, from_browser: false, earlier_app: false }
    }

    #[test]
    fn only_explicit_asks_may_open_a_new_tab() {
        assert_eq!(plan(&facts(Trigger::Startup)), Plan::Bring { may_open: true });
        assert_eq!(plan(&facts(Trigger::Reopen)), Plan::Bring { may_open: true });
        assert_eq!(plan(&facts(Trigger::Activate)), Plan::Bring { may_open: false });
        assert_eq!(plan(&facts(Trigger::PanelClosed)), Plan::Bring { may_open: false });
    }

    #[test]
    fn an_open_file_panel_is_never_left_behind() {
        for t in [Trigger::Activate, Trigger::Reopen] {
            assert_eq!(plan(&Facts { panel_open: true, ..facts(t) }), Plan::Nothing, "{t:?}");
        }
    }

    #[test]
    fn switching_in_is_ignored_while_starting_or_when_the_dock_click_handles_it() {
        assert_eq!(plan(&Facts { since_start: MS(1200), ..facts(Trigger::Activate) }), Plan::Nothing);
        assert_eq!(plan(&Facts { reopened: Some(MS(200)), ..facts(Trigger::Activate) }), Plan::Nothing);
        assert_eq!(plan(&Facts { reopened: Some(MS(5000)), ..facts(Trigger::Activate) }), Plan::Bring { may_open: false });
    }

    #[test]
    fn follow_can_be_turned_off_but_the_icon_still_works() {
        let off = |t| Facts { follow: false, ..facts(t) };
        assert_eq!(plan(&off(Trigger::Activate)), Plan::Nothing);
        assert_eq!(plan(&off(Trigger::PanelClosed)), Plan::Nothing);
        assert_eq!(plan(&off(Trigger::Reopen)), Plan::Bring { may_open: true });
    }

    #[test]
    fn coming_straight_from_the_page_passes_on_to_the_app_before() {
        let from_page = Facts { left_page: Some(MS(250)), from_browser: true, earlier_app: true, ..facts(Trigger::Activate) };
        assert_eq!(plan(&from_page), Plan::PassOn);
        // 少一樣就照平常帶回那一頁
        assert_eq!(plan(&Facts { left_page: None, ..from_page }), Plan::Bring { may_open: false });
        assert_eq!(plan(&Facts { left_page: Some(MS(4000)), ..from_page }), Plan::Bring { may_open: false }, "那一頁早就沒在看");
        assert_eq!(plan(&Facts { from_browser: false, ..from_page }), Plan::Bring { may_open: false }, "是從別的程式切過來的");
        assert_eq!(plan(&Facts { earlier_app: false, ..from_page }), Plan::Bring { may_open: false }, "不知道要放他去哪");
        // 點 Dock 圖示是明講要那一頁
        assert_eq!(plan(&Facts { trigger: Trigger::Reopen, ..from_page }), Plan::Bring { may_open: true });
        assert_eq!(plan(&Facts { reopened: Some(MS(100)), ..from_page }), Plan::Nothing);
    }

    #[test]
    fn browsers_are_told_apart_by_user_agent() {
        let mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";
        assert_eq!(Browser::from_ua(&format!("{mac} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0")), Some(Browser::Edge));
        assert_eq!(Browser::from_ua(&format!("{mac} Chrome/143.0.0.0 Safari/537.36")), Some(Browser::Chrome));
        assert_eq!(Browser::from_ua(&format!("{mac} Chrome/143.0.0.0 Safari/537.36 OPR/120.0.0.0")), None);
        assert_eq!(Browser::from_ua("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15"), Some(Browser::Safari));
        assert_eq!(Browser::from_ua("Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0"), Some(Browser::Firefox));
        assert_eq!(Browser::from_ua("curl/8.7.1"), None);
        for b in Browser::ALL {
            assert_eq!(Browser::from_name(b.name()), Some(b));
        }
        assert_eq!(Browser::from_name("-a Terminal"), None);
    }

    #[test]
    fn scripts_name_the_app_literally_and_take_urls_as_arguments() {
        let s = tab_script(Browser::Edge).unwrap();
        assert!(s.contains(r#"tell application id "com.microsoft.edgemac""#) && s.contains("set active tab index to bestTab"));
        // 沒有權限要在 try 外面出錯
        assert!(s.find("count of windows").unwrap() < s.find("try").unwrap());
        assert!(!s.contains("localhost"), "網址從參數進來，不拼進程式碼");
        let safari = tab_script(Browser::Safari).unwrap();
        assert!(safari.contains("set current tab to tab bestTab") && safari.contains("name of tabs of w"));
        assert_eq!(tab_script(Browser::Firefox), None);
    }

    #[test]
    fn only_a_clear_answer_counts_as_missing() {
        assert_eq!(read_outcome(true, "found\n"), Found::Found);
        assert_eq!(read_outcome(true, "missing\n"), Found::Missing);
        assert_eq!(read_outcome(true, "closed\n"), Found::Closed);
        assert_eq!(read_outcome(false, ""), Found::Denied);
        assert_eq!(read_outcome(false, "missing"), Found::Denied);
        assert_eq!(read_outcome(true, ""), Found::Denied);
    }

    #[test]
    fn the_app_before_the_browser_is_remembered() {
        let app = |pid: i32, b: &str| App { pid, bundle: Some(b.to_string()) };
        let edge = ["com.microsoft.edgemac"];
        let mut list = Vec::new();
        for a in [app(1, "com.apple.finder"), app(2, "com.example.notes"), app(3, "com.microsoft.edgemac"), app(3, "com.microsoft.edgemac")] {
            remember_in(&mut list, a);
        }
        assert_eq!(list.len(), 3, "連續同一個只記一次");
        assert_eq!(earlier_in(&list, &edge), (true, Some(2)));
        remember_in(&mut list, app(2, "com.example.notes"));
        assert_eq!(earlier_in(&list, &edge), (false, None), "切過來之前不在瀏覽器");
        assert_eq!(earlier_in(&[app(3, "com.microsoft.edgemac")], &edge), (true, None));
        assert_eq!(earlier_in(&[], &edge), (false, None));
        for i in 0..20 {
            remember_in(&mut list, App { pid: 100 + i, bundle: None });
        }
        assert_eq!(list.len(), MAX_SEEN);
    }
}
