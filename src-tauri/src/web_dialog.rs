// 最後更新：2026-12-25 22:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增瀏覽器版的選檔 / 存檔視窗

//! 瀏覽器版的選檔與存檔：開系統原生的面板，拿到的是本機路徑。
//!
//! 不能用 dialog 外掛：它會把面板掛在主視窗上，瀏覽器版的主視窗是隱藏的，面板就不會出現。
//! 參數與回傳值跟 `@tauri-apps/plugin-dialog` 的 `open` / `save` 一致。
#[cfg(not(target_os = "macos"))]
use axum::http::StatusCode;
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
fn split_default(p: &str) -> (Option<&str>, &str) {
    match p.rsplit_once('/') {
        Some((dir, name)) => (Some(if dir.is_empty() { "/" } else { dir }), name),
        None => (None, p),
    }
}

pub fn show(app: &AppHandle, save: bool, options: Value) -> oneshot::Receiver<Response> {
    let (tx, rx) = oneshot::channel();
    let opts: Options = serde_json::from_value(options).unwrap_or_default();
    #[cfg(target_os = "macos")]
    let _ = app.run_on_main_thread(move || {
        let _ = tx.send(axum::Json(run(save, &opts)).into_response());
    });
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, save, opts, split_default);
        let _ = tx.send((StatusCode::NOT_IMPLEMENTED, "瀏覽器版的選檔視窗目前只支援 macOS").into_response());
    }
    rx
}

#[cfg(target_os = "macos")]
fn run(save: bool, opts: &Options) -> Value {
    use objc2::rc::Retained;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSModalPanelWindowLevel, NSModalResponseOK, NSOpenPanel, NSSavePanel};
    use objc2_foundation::{NSArray, NSString, NSURL};

    let Some(mtm) = MainThreadMarker::new() else { return Value::Null };
    let path_of = |u: Retained<NSURL>| u.path().map(|p| Value::from(p.to_string()));

    let configure = |p: &NSSavePanel| {
        let exts: Vec<_> = opts.filters.iter().flat_map(|f| &f.extensions).map(|e| NSString::from_str(e)).collect();
        if !exts.is_empty() {
            #[allow(deprecated)]
            p.setAllowedFileTypes(Some(&NSArray::from_retained_slice(&exts)));
        }
        if let Some(d) = &opts.default_path {
            let (dir, name) = split_default(d);
            if let Some(dir) = dir {
                p.setDirectoryURL(Some(&NSURL::fileURLWithPath_isDirectory(&NSString::from_str(dir), true)));
            }
            if save {
                p.setNameFieldStringValue(&NSString::from_str(name));
            }
        }
        // 使用者正在看的是瀏覽器：面板要浮在它上面，也要拿到鍵盤
        p.setLevel(NSModalPanelWindowLevel);
        #[allow(deprecated)]
        NSApplication::sharedApplication(mtm).activateIgnoringOtherApps(true);
        p.orderFrontRegardless();
    };

    if save {
        let p = NSSavePanel::savePanel(mtm);
        p.setCanCreateDirectories(true);
        configure(&p);
        return if p.runModal() == NSModalResponseOK { p.URL().and_then(path_of).unwrap_or(Value::Null) } else { Value::Null };
    }
    let p = NSOpenPanel::openPanel(mtm);
    p.setCanChooseFiles(!opts.directory);
    p.setCanChooseDirectories(opts.directory);
    p.setCanCreateDirectories(opts.directory);
    p.setAllowsMultipleSelection(opts.multiple);
    configure(&p);
    if p.runModal() != NSModalResponseOK {
        return Value::Null;
    }
    let mut paths = p.URLs().into_iter().filter_map(path_of);
    if opts.multiple {
        paths.collect()
    } else {
        paths.next().unwrap_or(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_path_is_split_into_folder_and_name() {
        assert_eq!(split_default("節目.aicut.json"), (None, "節目.aicut.json"));
        assert_eq!(split_default("/a/b c/節目.mp3"), (Some("/a/b c"), "節目.mp3"));
        assert_eq!(split_default("/x.mp3"), (Some("/"), "x.mp3"));
    }

    #[test]
    fn options_match_the_js_plugin() {
        let o: Options = serde_json::from_str(r#"{"multiple":true,"directory":false,"defaultPath":"/a/b","filters":[{"name":"音訊","extensions":["wav"]}]}"#).unwrap();
        assert!(o.multiple && !o.directory && o.default_path.as_deref() == Some("/a/b") && o.filters[0].extensions == ["wav"]);
        assert!(!serde_json::from_value::<Options>(serde_json::json!({ "directory": true })).unwrap().multiple);
    }
}
