// 最後更新：2026-12-29 18:36（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：讓 AI 聽片段：多量每一句的音量
//! 讓 AI 聽一小段剪好的聲音。
//!
//! 前端先把那一段照播放的樣子做成小檔（`<快取>/hear/`），這裡只收那個資料夾裡的檔，
//! 所以原始錄音、整集都送不出去。送完就把小檔拿掉。
//!
//! 實測過（2026-12-29）：ChatGPT 的 gpt-6.3-astra、Gemini Neon 真的聽得到停頓、爆音、雜訊；
//! 但兩家都聽不出接點前後差 10 dB，所以音量差、停頓長度由這裡直接量，一起交給 AI。
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, State};

use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::ffmpeg::FfmpegBins;
use crate::{proc, store};

const DIR: &str = "hear";
/// 三分鐘的小檔約 4 MB；超過這麼多就不是這裡做出來的東西。
const MAX_BYTES: u64 = 16 << 20;
/// 兩家都要自己先逾時，才拿得到它寫的原因。
const TIMEOUT: Duration = Duration::from_secs(150);

const RATE: usize = 16_000;
const WIN: usize = RATE / 100;
/// 接點兩邊各看多長來量音量。
const LOOK_SECS: f64 = 2.0;
/// 比兩邊說話的音量低這麼多就算停頓。
const QUIET_DB: f64 = 25.0;

/// 一個接點量到的東西。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Measured {
    /// 片段的第幾秒。
    pub sec: f64,
    /// 接點前、後說話的音量（dBFS）；那一邊沒有聲音就是 null。
    pub before_db: Option<f64>,
    pub after_db: Option<f64>,
    /// 接點上的停頓多長。
    pub gap_ms: u32,
}

#[derive(Debug, Serialize)]
pub struct Heard {
    /// AI 照 schema 回的那一包。
    pub reply: serde_json::Value,
    pub joins: Vec<Measured>,
    /// 每一句說話的音量（dBFS），順序同傳進來的 `spans`；沒有聲音就是 null。
    pub levels: Vec<Option<f64>>,
}

fn db(power: f64) -> f64 {
    10.0 * power.max(1e-10).log10()
}

/// 每 10 毫秒一格的音量。
fn windows(pcm: &[f32]) -> Vec<f64> {
    pcm.chunks(WIN).map(|c| db(c.iter().map(|x| f64::from(*x) * f64::from(*x)).sum::<f64>() / c.len() as f64)).collect()
}

/// 說話時的音量：只算離最大聲 20 dB 以內的格子，停頓不會把數字拉低。全是安靜就 None。
fn speech(w: &[f64]) -> Option<f64> {
    let top = w.iter().copied().fold(f64::MIN, f64::max);
    if w.is_empty() || top < -60.0 {
        return None;
    }
    let loud: Vec<f64> = w.iter().filter(|x| **x > top - 20.0).map(|x| 10f64.powf(x / 10.0)).collect();
    Some(db(loud.iter().sum::<f64>() / loud.len() as f64))
}

/// 每個接點量一次。secs 是片段的第幾秒。
pub fn measure(pcm: &[f32], secs: &[f64]) -> Vec<Measured> {
    let w = windows(pcm);
    let look = (LOOK_SECS * 100.0) as usize;
    secs.iter()
        .filter(|s| s.is_finite() && **s > 0.0)
        .map(|&sec| {
            let at = ((sec * 100.0).round() as usize).min(w.len());
            let (a, b) = (&w[at.saturating_sub(look)..at], &w[at..(at + look).min(w.len())]);
            let (before, after) = (speech(a), speech(b));
            // 兩邊各照自己的音量算安靜：後面整段比較小聲時，才不會把小聲的話當成停頓
            let quiet = |side: Option<f64>| side.map_or(f64::MAX, |x| x - QUIET_DB);
            let (qa, qb) = (quiet(before), quiet(after));
            let gap = a.iter().rev().take_while(|x| **x < qa).count() + b.iter().take_while(|x| **x < qb).count();
            let round = |x: f64| (x * 10.0).round() / 10.0;
            Measured { sec, before_db: before.map(round), after_db: after.map(round), gap_ms: gap as u32 * 10 }
        })
        .collect()
}

/// 每一句說話時的音量。spans 是片段的第幾秒到第幾秒。
pub fn levels(pcm: &[f32], spans: &[(f64, f64)]) -> Vec<Option<f64>> {
    let w = windows(pcm);
    let at = |s: f64| ((s.max(0.0) * 100.0).round() as usize).min(w.len());
    spans.iter().map(|&(a, b)| w.get(at(a)..at(b)).and_then(speech).map(|x| (x * 10.0).round() / 10.0)).collect()
}

async fn decode(bins: &FfmpegBins, path: &Path) -> AppResult<Vec<f32>> {
    let mut c = proc::cmd(&bins.ffmpeg);
    c.args(["-hide_banner", "-nostats", "-loglevel", "error", "-i"]).arg(path).args(["-ac", "1", "-ar", &RATE.to_string(), "-f", "f32le", "pipe:1"]);
    c.stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let out = c.output().await.map_err(|e| AppError::Ffmpeg(format!("ffmpeg 啟動失敗：{e}")))?;
    if !out.status.success() {
        return Err(AppError::Ffmpeg("這一段聲音讀不出來".into()));
    }
    Ok(out.stdout.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}

/// 只收我們自己做出來、放在那個資料夾裡的小檔。
pub fn own_clip(dir: &Path, path: &str) -> AppResult<PathBuf> {
    let no = || AppError::Invalid("只能聽剪輯台做出來的片段".into());
    let (dir, file) = (dir.canonicalize().map_err(|_| no())?, Path::new(path).canonicalize().map_err(|_| no())?);
    let meta = std::fs::metadata(&file)?;
    let ok = file.parent() == Some(dir.as_path()) && file.extension().is_some_and(|e| e == "mp3") && meta.is_file();
    if !ok || meta.len() == 0 || meta.len() > MAX_BYTES {
        return Err(no());
    }
    Ok(file)
}

async fn canceled(flag: &AtomicBool) {
    while !flag.load(Ordering::Relaxed) {
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
}

/// 聽一段。`joins` 是接點在片段的第幾秒。取消用 `render_cancel(job_id)`。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn ai_hear(app: AppHandle, state: State<'_, AppState>, job_id: String, backend: String, model: String, path: String, prompt: String, schema: serde_json::Value, joins: Vec<f64>, spans: Vec<(f64, f64)>) -> AppResult<Heard> {
    let clip = own_clip(&store::app_cache_dir(&app)?.join(DIR), &path)?;
    let bins = state.ffmpeg_bins().await?;
    let effort = state.settings.read().codex_effort.clone();
    let flag = state.cancel_flag(&job_id);
    let work = async {
        let pcm = decode(&bins, &clip).await?;
        let (joins, levels) = (measure(&pcm, &joins), levels(&pcm, &spans));
        let reply = match backend.as_str() {
            "codex" => crate::codex::hear(&clip, &prompt, &schema, &model, &effort, TIMEOUT).await?,
            "antigravity" => crate::agy::hear(&clip, &prompt, &schema, &model, TIMEOUT).await?,
            // 不替他轉給別家：額度和同意都是各家分開的
            _ => return Err(AppError::Agent("這個 AI 聽不到聲音".into())),
        };
        Ok(Heard { reply, joins, levels })
    };
    let out = tokio::select! {
        r = work => r,
        () = canceled(&flag) => Err(AppError::Canceled),
    };
    state.clear_flag(&job_id);
    let _ = tokio::fs::remove_file(&clip).await;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(secs: f64, amp: f32) -> Vec<f32> {
        (0..(secs * RATE as f64) as usize).map(|i| amp * (i as f32 * 0.2).sin()).collect()
    }

    #[test]
    fn measures_the_level_step_and_the_pause() {
        let mut pcm = tone(3.0, 0.5);
        pcm.extend(tone(0.3, 0.0));
        pcm.extend(tone(3.0, 0.158)); // -10 dB
        let m = &measure(&pcm, &[3.1])[0];
        assert!((m.before_db.unwrap() - m.after_db.unwrap() - 10.0).abs() < 0.3, "{m:?}");
        assert!((280..=320).contains(&m.gap_ms), "{m:?}");
    }

    #[test]
    fn a_much_quieter_side_is_not_a_pause() {
        let mut pcm = tone(2.0, 0.5);
        pcm.extend(tone(2.0, 0.02)); // -28 dB，但一直有聲音
        assert_eq!(measure(&pcm, &[2.0])[0].gap_ms, 0);
    }

    #[test]
    fn silence_and_out_of_range_do_not_panic() {
        let m = measure(&tone(1.0, 0.0), &[0.5, 9.0, -1.0, f64::NAN]);
        assert_eq!(m.len(), 2);
        assert_eq!((m[0].before_db, m[0].after_db), (None, None));
        assert!(measure(&[], &[1.0])[0].before_db.is_none());
    }

    #[test]
    fn levels_per_sentence() {
        let mut pcm = tone(1.0, 0.5);
        pcm.extend(tone(1.0, 0.1)); // -14 dB
        let l = levels(&pcm, &[(0.0, 1.0), (1.0, 2.0), (5.0, 9.0), (1.0, 0.5), (f64::NAN, 1.0)]);
        assert!((l[0].unwrap() - l[1].unwrap() - 14.0).abs() < 0.3, "{l:?}");
        assert_eq!((l.len(), l[2], l[3]), (5, None, None));
    }

    #[test]
    fn only_our_own_small_clips() {
        let root = std::env::temp_dir().join(format!("aicut-hear-{}", uuid::Uuid::new_v4()));
        let dir = root.join("hear");
        std::fs::create_dir_all(&dir).unwrap();
        let put = |p: PathBuf| {
            std::fs::write(&p, b"x").unwrap();
            p.to_string_lossy().into_owned()
        };
        assert!(own_clip(&dir, &put(dir.join("a.mp3"))).is_ok());
        assert!(own_clip(&dir, &put(root.join("錄音.mp3"))).is_err());
        assert!(own_clip(&dir, &put(dir.join("a.wav"))).is_err());
        assert!(own_clip(&dir, &dir.join("../錄音.mp3").to_string_lossy()).is_err());
        assert!(own_clip(&dir, &dir.join("沒有.mp3").to_string_lossy()).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}
