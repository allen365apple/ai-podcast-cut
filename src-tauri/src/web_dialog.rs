// 最後更新：2026-12-29 20:28（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：併入發給夥伴的安裝與更新

//! 瀏覽器版的選檔與存檔：開系統原生的面板，拿到的是本機路徑。
//!
//! macOS 不能用 dialog 外掛：它會把面板掛在主視窗上，瀏覽器版的主視窗是隱藏的，面板就不會出現。
//! 其他系統用外掛，另外借一個最上層的小視窗當主人（見 `run_plugin`）。
//! 參數與回傳值跟 `@tauri-apps/plugin-dialog` 的 `open` / `save` 一致。
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::Value;
use tauri::AppHandle;
use tokio::sync::oneshot;

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Options {
    multiple: bool,
    directory: bool,
    default_path: Option<String>,
    filters: Vec<Filter>,
}

#[derive(Deserialize)]
struct Filter {
    extensions: Vec<String>,
}

/// 預設路徑 → （資料夾, 檔名）。只給檔名時沒有資料夾，面板會停在上次的位置。
/// Windows 的路徑用反斜線，磁碟根目錄（`C:\`）要把那一槓留著。
fn split_default(p: &str) -> (Option<&str>, &str) {
    match p.rfind(['/', '\\']) {
        Some(i) => {
            let root = i == 0 || p[..i].ends_with(':');
            (Some(if root { &p[..=i] } else { &p[..i] }), &p[i + 1..])
        }
        None => (None, p),
    }
}

pub fn show(app: &AppHandle, save: bool, options: Value) -> oneshot::Receiver<Response> {
    let (tx, rx) = oneshot::channel();
    let opts: Options = serde_json::from_value(options).unwrap_or_default();
    #[cfg(target_os = "macos")]
    let _ = app.run_on_main_thread(move || run(save, &opts, tx));
    #[cfg(not(target_os = "macos"))]
    run_plugin(app, save, &opts, tx);
    rx
}

/// 選檔視窗開著。這時候這個程式被切到前面是為了那個視窗，不能把人帶回瀏覽器（web_focus.rs）。
static PANEL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn panel_open() -> bool {
    PANEL.load(std::sync::atomic::Ordering::Relaxed)
}

/// macOS 以外：用 dialog 外掛的面板。
///
/// 這個程式沒有看得到的視窗，面板沒有主人的話會開在瀏覽器後面，使用者以為沒反應。
/// 所以借一個一點大、永遠在最上層的視窗當它的主人，選完就收掉。
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn run_plugin(app: &AppHandle, save: bool, opts: &Options, tx: oneshot::Sender<Response>) {
    use tauri_plugin_dialog::{DialogExt, FilePath};

    let owner = tauri::WebviewWindowBuilder::new(app, format!("picker-{}", uuid::Uuid::new_v4()), tauri::WebviewUrl::External("about:blank".parse().expect("static url")))
        .title("")
        .inner_size(1.0, 1.0)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .center()
        .build()
        .ok();
    let mut d = app.dialog().file();
    if let Some(w) = &owner {
        d = d.set_parent(w);
    }
    let exts: Vec<&str> = opts.filters.iter().flat_map(|f| &f.extensions).map(String::as_str).collect();
    if !exts.is_empty() {
        d = d.add_filter("", &exts);
    }
    if let Some(p) = &opts.default_path {
        let (dir, name) = split_default(p);
        if let Some(dir) = dir {
            d = d.set_directory(dir);
        }
        if save && !name.is_empty() {
            d = d.set_file_name(name);
        }
    }
    let path = |p: FilePath| p.into_path().ok().map(|p| Value::from(p.to_string_lossy().into_owned()));
    let done = move |v: Value| {
        if let Some(w) = owner {
            let _ = w.close();
        }
        let _ = tx.send(axum::Json(v).into_response());
    };
    if save {
        d.save_file(move |p| done(p.and_then(path).unwrap_or(Value::Null)));
    } else if opts.directory {
        d.pick_folder(move |p| done(p.and_then(path).unwrap_or(Value::Null)));
    } else if opts.multiple {
        d.pick_files(move |ps| done(ps.map_or(Value::Null, |v| v.into_iter().filter_map(path).collect())));
    } else {
        d.pick_file(move |p| done(p.and_then(path).unwrap_or(Value::Null)));
    }
}

#[cfg(target_os = "macos")]
thread_local! {
    /// 現在開著的那個選檔視窗。只在主執行緒碰。
    static OPEN: std::cell::RefCell<Option<objc2::rc::Retained<objc2_app_kit::NSSavePanel>>> = const { std::cell::RefCell::new(None) };
}

/// 開一個選檔視窗，選完（或取消）才回話。
///
/// 不用 `runModal`：它會把主執行緒卡在這個視窗上，視窗一旦被蓋住或那一頁重新整理了，
/// 後面每一次「開啟音檔」都排在它後面，永遠等不到。現在視窗不擋任何東西；
/// 再要一次就把上一個收掉、開新的，所以怎麼按都叫得出來。
#[cfg(target_os = "macos")]
fn run(save: bool, opts: &Options, tx: oneshot::Sender<Response>) {
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSEvent, NSModalPanelWindowLevel, NSModalResponse, NSModalResponseOK, NSOpenPanel, NSSavePanel, NSScreen};
    use objc2_foundation::{NSArray, NSPoint, NSRect, NSString, NSURL};
    use std::cell::Cell;

    let reply = Cell::new(Some(tx));
    let answer = move |v: Value| {
        if let Some(tx) = reply.take() {
            let _ = tx.send(axum::Json(v).into_response());
        }
    };
    let Some(mtm) = MainThreadMarker::new() else { return answer(Value::Null) };
    PANEL.store(true, std::sync::atomic::Ordering::Relaxed);
    // 借用要先放掉：收掉舊的那個會當場叫到它的回話，那裡面也要碰 OPEN
    let old = OPEN.with(|o| o.borrow_mut().take());
    if let Some(old) = old {
        unsafe { old.cancel(None) };
    }

    fn path_of(u: Retained<NSURL>) -> Option<Value> {
        u.path().map(|p| Value::from(p.to_string()))
    }
    let (panel, picked): (Retained<NSSavePanel>, Box<dyn Fn() -> Value>) = if save {
        let p = NSSavePanel::savePanel(mtm);
        p.setCanCreateDirectories(true);
        let q = p.clone();
        (p, Box::new(move || q.URL().and_then(path_of).unwrap_or(Value::Null)))
    } else {
        let p = NSOpenPanel::openPanel(mtm);
        p.setCanChooseFiles(!opts.directory);
        p.setCanChooseDirectories(opts.directory);
        p.setCanCreateDirectories(opts.directory);
        p.setAllowsMultipleSelection(opts.multiple);
        let (q, multiple) = (p.clone(), opts.multiple);
        let picked = move || {
            let mut paths = q.URLs().into_iter().filter_map(path_of);
            if multiple {
                paths.collect()
            } else {
                paths.next().unwrap_or(Value::Null)
            }
        };
        (Retained::into_super(p), Box::new(picked))
    };

    let exts: Vec<_> = opts.filters.iter().flat_map(|f| &f.extensions).map(|e| NSString::from_str(e)).collect();
    if !exts.is_empty() {
        #[allow(deprecated)]
        panel.setAllowedFileTypes(Some(&NSArray::from_retained_slice(&exts)));
    }
    if let Some(d) = &opts.default_path {
        let (dir, name) = split_default(d);
        if let Some(dir) = dir {
            panel.setDirectoryURL(Some(&NSURL::fileURLWithPath_isDirectory(&NSString::from_str(dir), true)));
        }
        if save {
            panel.setNameFieldStringValue(&NSString::from_str(name));
        }
    }
    // 使用者正在看的是瀏覽器：視窗要浮在它上面；點回瀏覽器也不能躲起來（這個程式沒有視窗可以把它叫回來）
    panel.setLevel(NSModalPanelWindowLevel);
    panel.setHidesOnDeactivate(false);

    let me = Retained::as_ptr(&panel) as usize;
    let done = RcBlock::new(move |resp: NSModalResponse| {
        let mine = OPEN.with(|o| {
            let mut o = o.borrow_mut();
            let mine = o.as_ref().is_some_and(|x| Retained::as_ptr(x) as usize == me);
            if mine {
                o.take();
            }
            mine
        });
        answer(if resp == NSModalResponseOK { picked() } else { Value::Null });
        // 被新的選檔視窗換掉的那一個不算關：新的還開著
        if mine {
            PANEL.store(false, std::sync::atomic::Ordering::Relaxed);
            crate::web::focus(crate::web_focus::Trigger::PanelClosed);
        }
    });
    panel.beginWithCompletionHandler(&done);
    #[allow(deprecated)]
    NSApplication::sharedApplication(mtm).activateIgnoringOtherApps(true);
    panel.makeKeyAndOrderFront(None);
    // 放在滑鼠所在那個螢幕的正中間（使用者剛在那裡按了「開啟音檔」）。
    // 要等視窗出來之後再擺：它一出來會換成上次的大小，先擺會偏掉。
    let mouse = NSEvent::mouseLocation();
    let inside = |r: NSRect| mouse.x >= r.origin.x && mouse.x < r.origin.x + r.size.width && mouse.y >= r.origin.y && mouse.y < r.origin.y + r.size.height;
    let screen = NSScreen::screens(mtm).into_iter().find(|s| inside(s.frame())).or_else(|| NSScreen::mainScreen(mtm));
    match screen {
        Some(screen) => {
            let (area, size) = (screen.visibleFrame(), panel.frame().size);
            panel.setFrameOrigin(NSPoint::new(area.origin.x + (area.size.width - size.width) / 2.0, area.origin.y + (area.size.height - size.height) / 2.0));
        }
        None => panel.center(),
    }
    OPEN.with(|o| *o.borrow_mut() = Some(panel));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_path_is_split_into_folder_and_name() {
        assert_eq!(split_default("節目.aicut.json"), (None, "節目.aicut.json"));
        assert_eq!(split_default("/a/b c/節目.mp3"), (Some("/a/b c"), "節目.mp3"));
        assert_eq!(split_default("/x.mp3"), (Some("/"), "x.mp3"));
        assert_eq!(split_default(r"C:\Users\me\節目.mp3"), (Some(r"C:\Users\me"), "節目.mp3"));
        assert_eq!(split_default(r"C:\x.mp3"), (Some(r"C:\"), "x.mp3"));
    }

    #[test]
    fn options_match_the_js_plugin() {
        let o: Options = serde_json::from_str(r#"{"multiple":true,"directory":false,"defaultPath":"/a/b","filters":[{"name":"音訊","extensions":["wav"]}]}"#).unwrap();
        assert!(o.multiple && !o.directory && o.default_path.as_deref() == Some("/a/b") && o.filters[0].extensions == ["wav"]);
        assert!(!serde_json::from_value::<Options>(serde_json::json!({ "directory": true })).unwrap().multiple);
    }
}
