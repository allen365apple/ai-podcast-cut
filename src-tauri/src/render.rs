// 最後更新：2026-12-30 14:16（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：mp3、m4a 可以指定位元率
//! 輸出：混音 → 範圍濾波（有才做）→ 聲音面板 → 對齊目標響度 → 編碼。
//!
//! 聲音怎麼處理都在 `sound.rs`，跟播放時聽到的是同一份運算；ffmpeg 只負責編碼。
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::error::{AppError, AppResult};
use crate::ffmpeg::FfmpegBins;
use crate::proc;
use crate::sound::{self, Draft, Fit, Loud, Show, SoundPlan};
use crate::timeline::MixClip;

pub(crate) const SR: u32 = 48_000;

#[derive(Debug, Clone, Deserialize)]
pub struct RenderPlan {
    /// 混音清單，前端 `src/engine/mix.ts` 編的，播放用的也是這一份。
    pub clips: Vec<MixClip>,
    /// 降噪、壓縮器、EQ、逐段音量。
    #[serde(default)]
    pub sound: SoundPlan,
    pub target_lufs: f64,
    /// 成品多長。結尾那一段靜音時不在 clips 裡，光看 clips 會少算。
    #[serde(default)]
    pub out_ms: f64,
    pub true_peak_dbtp: f64,
    /// 總音量開多少。沒給就算到剛好是目標響度；手動調的、分軌（沿用完整混音的）會給。
    #[serde(default)]
    pub gain_db: Option<f64>,
    /// mp3 | m4a | wav | flac | ogg | opus | aiff（formats.rs 是唯一的表；不認得就是錯誤）
    pub format: String,
    /// 無損格式的位元深度（0 = 16）。
    #[serde(default)]
    pub bit_depth: u32,
    /// mp3、m4a 的位元率（0 = 原本的音質）。
    #[serde(default)]
    pub kbps: u32,
    pub out_path: String,
    pub channels: u32,
    /// 試聽：不對齊目標響度，編碼用小檔。
    #[serde(default)]
    pub preview: bool,
    /// 章節（ffmetadata 全文，前端 analysis/chapters.ts 產生；跳脫規則很細，只寫一份）。
    #[serde(default)]
    pub chapters_meta: Option<String>,
    /// 寧可小聲，也不要壓到動態。
    #[serde(default)]
    pub preserve_dynamics: bool,
    /// 範圍濾波（降噪 / 去爆音…）：成品時間的區域，只修人聲（fx.rs）。
    #[serde(default)]
    pub fx_regions: Vec<crate::fx::FxRegion>,
}

#[derive(Serialize, Clone)]
struct Progress<'a> {
    job_id: &'a str,
    /// cut | fx | measure | encode
    stage: &'a str,
    pct: f32,
}

#[derive(Serialize, Clone, Default)]
pub struct RenderDone {
    pub job_id: String,
    pub ok: bool,
    pub out_path: Option<String>,
    pub error: Option<String>,
    pub output_lufs: Option<f64>,
    pub output_tp: Option<f64>,
    /// 總音量開了多少，分軌輸出要沿用。
    pub gain_db: Option<f64>,
    /// 限幅器壓最多的一次（0 或負值）。
    pub limited_db: Option<f64>,
    pub elapsed_ms: u64,
    /// 沒帶進成品的東西（例如 flac 不能寫章節）—— 要列出來，不能默默少掉。
    pub dropped: Vec<String>,
}

pub(crate) fn emit_progress(app: &AppHandle, job_id: &str, stage: &str, pct: f32) {
    let _ = app.emit("render-progress", Progress { job_id, stage, pct: pct.clamp(0.0, 100.0) });
}

pub(crate) fn ms_to_frames(ms: f64) -> u64 {
    ((ms.max(0.0) / 1000.0) * SR as f64).round() as u64
}

/// 成品幾格：照時間軸的長度，結尾靜音也留著。完全沒有聲音是 0（不能輸出）。
fn length(plan: &RenderPlan) -> u64 {
    match crate::timeline::total_frames(&plan.clips) {
        0 => 0,
        n => n.max(ms_to_frames(plan.out_ms)),
    }
}

/// 整數百分比有變才回報，不然一秒會送幾千次。
fn steps(app: &AppHandle, job_id: &str, stage: &'static str) -> impl Fn(f32) + Send + Sync {
    let (app, job_id, last) = (app.clone(), job_id.to_string(), std::sync::atomic::AtomicI32::new(-1));
    move |pct| {
        if last.fetch_max(pct as i32, Ordering::Relaxed) < pct as i32 {
            emit_progress(&app, &job_id, stage, pct);
        }
    }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| AppError::Io(format!("輸出中斷：{e}")))?
}

/// 每個來源檔準備成可以直接讀的樣子。
pub async fn prepare(app: &AppHandle, bins: &FfmpegBins, clips: &[MixClip]) -> AppResult<HashMap<String, PathBuf>> {
    let mut files = HashMap::new();
    for c in clips {
        if !files.contains_key(&c.path) {
            files.insert(c.path.clone(), crate::pcm::ready(app, async { Ok(bins.clone()) }, &c.path).await?);
        }
    }
    Ok(files)
}

/// 主錄音安靜時的頻譜（降噪要用）。
pub fn noise_for(clips: &[MixClip], files: &HashMap<String, PathBuf>, ch: usize) -> AppResult<Vec<f32>> {
    clips.iter().find(|c| !c.bed).and_then(|c| files.get(&c.path)).map_or(Ok(vec![]), |p| sound::noise_of(p, ch))
}

/// 編碼。聲音一邊調總音量一邊送進 ffmpeg，不用再寫一個暫存檔。
#[allow(clippy::too_many_arguments)]
async fn encode(app: &AppHandle, bins: &FfmpegBins, plan: &RenderPlan, draft: Draft, files: Arc<HashMap<String, PathBuf>>, gain_db: f64, meta: Option<&Path>, out: &Path, job_id: &str, cancel: &Arc<AtomicBool>) -> AppResult<Loud> {
    let (fmt, codec): (&str, Vec<String>) = if plan.preview {
        ("mp3", ["-c:a", "libmp3lame", "-q:a", "5"].map(String::from).to_vec())
    } else {
        crate::formats::codec_args(&plan.format, plan.bit_depth, plan.kbps)?
    };
    let ch = plan.channels.clamp(1, 2);
    let mut c = proc::cmd(&bins.ffmpeg);
    c.args(["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-f", "f32le", "-ar", "48000", "-ac", &ch.to_string(), "-i", "pipe:0"]);
    if let Some(m) = meta {
        c.arg("-i").arg(m).args(["-map", "0:a", "-map_metadata", "1"]);
    }
    // 聲道佈局要講明白，沒有名字的佈局 aac 編碼器不收
    c.args(["-af", if ch == 1 { "aformat=channel_layouts=mono" } else { "aformat=channel_layouts=stereo" }]);
    c.args(&codec).args(["-f", fmt]).arg(out);
    c.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = c.spawn().map_err(|e| AppError::Ffmpeg(format!("ffmpeg 啟動失敗：{e}")))?;
    let mut stdin = child.stdin.take().expect("stdin");
    let mut stderr = child.stderr.take().expect("stderr");
    let said = tokio::spawn(async move {
        let mut s = String::new();
        let _ = stderr.read_to_string(&mut s).await;
        s
    });
    let (tx, mut rx) = tokio::sync::mpsc::channel::<(Vec<u8>, f32)>(16);
    let (ceiling, stop, clips) = (plan.true_peak_dbtp, cancel.clone(), plan.clips.clone());
    let work = tokio::spawn(blocking(move || {
        // 送不出去 = ffmpeg 已經不收了，原因在它的 stderr
        draft.finish(sound::beds_of(&clips, &files)?, gain_db, ceiling, &stop, |b, pct| tx.blocking_send((b, pct)).map_err(|_| AppError::Ffmpeg("編碼中斷".into())))
    }));
    let show = steps(app, job_id, "encode");
    while let Some((b, pct)) = rx.recv().await {
        if stdin.write_all(&b).await.is_err() {
            break;
        }
        show(pct);
    }
    drop((rx, stdin));
    let loud = work.await.map_err(|e| AppError::Io(format!("輸出中斷：{e}")))?;
    if matches!(loud, Err(AppError::Canceled)) {
        let _ = child.start_kill();
        return loud;
    }
    let status = child.wait().await?;
    let said = said.await.unwrap_or_default();
    if !status.success() {
        // 真正的原因通常在最後一行的前面幾行
        let lines: Vec<&str> = said.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        return Err(AppError::Ffmpeg(format!("編碼失敗：{}", lines[lines.len().saturating_sub(4)..].join(" / "))));
    }
    loud
}

/// 整條輸出流程（背景任務呼叫）。
pub async fn run(app: AppHandle, bins: FfmpegBins, plan: RenderPlan, work_dir: PathBuf, job_id: String, cancel: Arc<AtomicBool>) -> RenderDone {
    let t0 = Instant::now();
    let out_path = PathBuf::from(&plan.out_path);
    let out_part = PathBuf::from(format!("{}.part", plan.out_path));
    let temp = |name: &str| work_dir.join(format!("{name}-{job_id}"));
    let (cut, fixed, draft, meta) = (temp("cut.wav"), temp("fx.wav"), temp("draft.f32"), temp("chapters.txt"));
    let chapters = plan.chapters_meta.clone().filter(|t| !t.trim().is_empty() && !plan.preview);
    let can_chapter = crate::formats::supports_chapters(&plan.format);
    let result: AppResult<(Loud, f64)> = async {
        let total = length(&plan);
        if total == 0 {
            return Err(AppError::Invalid("沒有可輸出的保留段".into()));
        }
        // 會失敗的先驗，不要算了一分鐘才發現
        if !plan.preview {
            crate::formats::codec_args(&plan.format, plan.bit_depth, plan.kbps)?;
        }
        crate::fx::validate_regions(&plan.fx_regions, total)?;
        if let Some(dir) = out_path.parent() {
            tokio::fs::create_dir_all(dir).await?;
        }
        let files = Arc::new(prepare(&app, &bins, &plan.clips).await?);
        let plan = Arc::new(plan.clone());
        let ch = plan.channels.clamp(1, 2) as usize;

        // 範圍濾波用 ffmpeg 做，要先有人聲的檔案。只修人聲，不修配樂
        let voice = if plan.fx_regions.is_empty() {
            None
        } else {
            let (p, f, out, stop, show) = (plan.clone(), files.clone(), cut.clone(), cancel.clone(), steps(&app, &job_id, "cut"));
            blocking(move || {
                let list: Vec<_> = p.clips.iter().filter(|c| !c.bed).collect();
                crate::timeline::render(&list, &f, total, ch, &out, &stop, |pct| show(pct / 2.0))
            })
            .await?;
            emit_progress(&app, &job_id, "fx", 0.0);
            crate::fx::punch_in(&app, &bins, &plan, &cut, &fixed, &job_id, &cancel).await?;
            Some(fixed.clone())
        };

        let (p, path, stop, all) = (plan.clone(), draft.clone(), cancel.clone(), files.clone());
        let show = steps(&app, &job_id, if voice.is_some() { "fx" } else { "cut" });
        let measured = steps(&app, &job_id, "measure");
        let (d, fit): (Draft, Option<Fit>) = blocking(move || {
            let noise = noise_for(&p.clips, &files, ch)?;
            let d = Draft::make(&Show { clips: &p.clips, files: &files, ch, total, sound: &p.sound, noise, voice }, &path, &stop, show)?;
            measured(0.0);
            let fit = if p.gain_db.is_some() || p.preview { None } else { Some(d.solve(p.target_lufs, p.true_peak_dbtp, p.preserve_dynamics, &stop)?) };
            measured(100.0);
            Ok((d, fit))
        })
        .await?;
        let gain = plan.gain_db.or(fit.map(|f| f.gain_db)).unwrap_or(0.0);
        let meta = match &chapters {
            Some(t) if can_chapter => {
                tokio::fs::write(&meta, t.as_bytes()).await?;
                Some(meta.as_path())
            }
            _ => None,
        };
        let loud = encode(&app, &bins, &plan, d, all, gain, meta, &out_part, &job_id, &cancel).await?;
        tokio::fs::rename(&out_part, &out_path).await?;
        Ok((loud, gain))
    }
    .await;
    for f in [&cut, &fixed, &draft, &meta] {
        let _ = tokio::fs::remove_file(f).await;
    }
    let elapsed_ms = t0.elapsed().as_millis() as u64;
    match result {
        Ok((loud, gain)) => RenderDone {
            job_id,
            ok: true,
            out_path: Some(plan.out_path),
            output_lufs: Some(loud.lufs),
            output_tp: Some(loud.true_peak),
            gain_db: Some(gain),
            limited_db: Some(loud.limited_db),
            elapsed_ms,
            dropped: if chapters.is_some() && !can_chapter { vec!["章節".into()] } else { vec![] },
            ..Default::default()
        },
        Err(e) => {
            let _ = tokio::fs::remove_file(&out_part).await;
            RenderDone { job_id, error: Some(e.message()), elapsed_ms, ..Default::default() }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn length_keeps_trailing_silence() {
        let plan = |clips: &str, rest: &str| -> RenderPlan {
            serde_json::from_str(&format!(r#"{{"clips":[{clips}],"target_lufs":-14,"true_peak_dbtp":-1,"format":"wav","out_path":"/o.wav","channels":2{rest}}}"#)).unwrap()
        };
        let clip = r#"{"path":"/a","src":0,"out":0,"len":240000,"gain_db":0,"fade_in":0,"fade_out":0,"linear_in":true,"linear_out":true,"points":[],"bed":false}"#;
        assert_eq!(length(&plan(clip, r#","out_ms":10000"#)), 480_000);
        assert_eq!(length(&plan(clip, "")), 240_000);
        assert_eq!(length(&plan("", r#","out_ms":10000"#)), 0);
    }
}
