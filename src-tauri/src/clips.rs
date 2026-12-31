// 最後更新：2026-12-31 04:18（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：一個樣本一個樣本找被切平的波峰，破音不再用分析檔猜
//! 破音：錄音當下開太大聲，波峰被切平。看的是「高處連續好幾個樣本幾乎不動」，不是「有沒有頂到最大」——
//! 分析檔把左右合成一軌，兩邊一樣的錄音會大 3 dB，拿它看有沒有頂到最大，乾淨的錄音也會被說成破音。
//!
//! 拿真的人聲和合成語音量過（60 秒，WAV）：沒破的 0 處，純音 80–200 Hz 也是 0 處；切掉 3 dB 找到 12–18 處，6 dB 15–16 處。
//! mp3、m4a 壓縮過，平的地方會被磨掉，找到的只剩零頭：那種檔不能說「沒有破音」（前端會講）。
use std::path::Path;
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use tokio::io::AsyncReadExt;

use crate::error::{AppError, AppResult};
use crate::ffmpeg::FfmpegBins;
use crate::fx::{roll_plan, wet_filter, RangeFx};
use crate::pcm::{Reader, SR};
use crate::proc;
use crate::render::ms_to_frames;

/// 比這小聲的平頂不看：安靜的地方本來就平。
const LOUD: f32 = 0.4;
/// 相鄰兩個樣本差不到這個比例就算沒動。
const FLAT: f32 = 0.0005;
/// 連續幾個才算一個平頂。
const RUN: usize = 4;
/// 平頂的一邊要有轉角：低沉的聲音波峰也很緩，但它是慢慢彎過去的。
const CORNER: f32 = 0.004;
/// 離這麼近的平頂算同一處。
const JOIN: u64 = SR as u64 / 4;
/// 一處至少幾個平頂；零星一兩個聽不出來。
const LEAST: u32 = 3;
const BLOCK: usize = 1 << 16;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Spot {
    pub start_ms: f64,
    pub end_ms: f64,
    /// 幾個波峰被切平。
    pub tops: u32,
}

/// 要重新查的一段：錄音上的時間，和輸出時會套的修復。
#[derive(Debug, Clone, Deserialize)]
pub struct Part {
    pub start_ms: f64,
    pub end_ms: f64,
    pub chain: Vec<RangeFx>,
}

#[derive(Default, Clone, Copy)]
struct Side {
    last: f32,
    /// 目前這一段平的從第幾格開始、有幾個樣本。
    from: u64,
    n: usize,
    /// 進到這一段之前那一步有多陡。
    into: f32,
}

/// 一塊一塊餵進來，最後收成一處一處。
#[derive(Default)]
struct Finder {
    at: u64,
    sides: [Side; 2],
    /// 平頂：(第幾格開始, 第幾格結束)。
    tops: Vec<(u64, u64)>,
}

impl Finder {
    fn feed(&mut self, frames: &[f32]) {
        for f in frames.chunks_exact(2) {
            for (s, &x) in self.sides.iter_mut().zip(f) {
                let step = (x - s.last).abs();
                if s.n > 0 && x * s.last > 0.0 && x.abs() >= LOUD && step <= FLAT * x.abs() {
                    s.n += 1;
                } else {
                    if s.n >= RUN && s.into.max(step) >= CORNER * s.last.abs() {
                        self.tops.push((s.from, self.at));
                    }
                    (s.from, s.n, s.into) = (self.at, 1, step);
                }
                s.last = x;
            }
            self.at += 1;
        }
    }

    fn spots(mut self) -> Vec<Spot> {
        self.feed(&[0.0, 0.0]);
        self.tops.sort_unstable();
        let mut out: Vec<(u64, u64, u32)> = Vec::new();
        for (a, b) in self.tops {
            match out.last_mut() {
                Some(l) if a <= l.1 + JOIN => (l.1, l.2) = (l.1.max(b), l.2 + 1),
                _ => out.push((a, b, 1)),
            }
        }
        let ms = |f: u64| f as f64 * 1000.0 / SR as f64;
        out.into_iter().filter(|s| s.2 >= LEAST).map(|(a, b, tops)| Spot { start_ms: ms(a), end_ms: ms(b), tops }).collect()
    }
}

/// 整個檔（`pcm::ready` 給的那一份）。
pub fn scan(file: &Path) -> AppResult<Vec<Spot>> {
    let mut r = Reader::open(file)?.ok_or_else(|| AppError::Invalid("讀不到聲音".into()))?;
    let total = r.frames();
    let mut f = Finder::default();
    let mut buf = vec![0f32; BLOCK * 2];
    let mut at = 0u64;
    while at < total {
        let n = (total - at).min(BLOCK as u64) as usize;
        r.read(at as i64, &mut buf[..n * 2])?;
        f.feed(&buf[..n * 2]);
        at += n as u64;
    }
    Ok(f.spots())
}

/// 修過之後的那一段還有幾處：跟輸出套同一串濾鏡（做法跟 `fx::preview` 一樣）。時間是錄音上的。
pub async fn scan_wet(bins: &FfmpegBins, file: &Path, p: &Part) -> AppResult<Vec<Spot>> {
    let start = p.start_ms.max(0.0);
    let len = ms_to_frames((p.end_ms - start).clamp(20.0, 600_000.0));
    let (pre, post, skip) = roll_plan(&p.chain, ms_to_frames(start), false);
    let n_in = len + pre + post;
    let af = format!("aresample=48000,{},atrim=start_sample={}:end_sample={}", wet_filter(&p.chain, n_in, post), skip, skip + len);
    let mut c = proc::cmd(&bins.ffmpeg);
    c.args(["-nostdin", "-hide_banner", "-loglevel", "error"]);
    c.args(["-ss", &format!("{:.6}", (ms_to_frames(start) - pre) as f64 / SR as f64), "-t", &format!("{:.6}", n_in as f64 / SR as f64), "-i"]);
    c.arg(file);
    c.args(["-vn", "-af", &af, "-ac", "2", "-ar", "48000", "-f", "f32le", "-"]);
    c.stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let mut child = c.spawn().map_err(|e| AppError::Ffmpeg(format!("ffmpeg 啟動失敗：{e}")))?;
    let mut raw = Vec::new();
    child.stdout.take().expect("piped").read_to_end(&mut raw).await?;
    if !child.wait().await?.success() || raw.is_empty() {
        return Err(AppError::Ffmpeg("修過的聲音讀不出來".into()));
    }
    let wet: Vec<f32> = raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    let mut f = Finder::default();
    f.feed(&wet);
    Ok(f.spots().into_iter().map(|s| Spot { start_ms: s.start_ms + start, end_ms: s.end_ms + start, ..s }).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 一秒的聲音：基音加兩個泛音，放大 `gain` 倍再切在 `top`。
    fn voice(hz: f32, gain: f32, top: f32) -> Vec<f32> {
        (0..SR)
            .flat_map(|i| {
                let w = i as f32 / SR as f32 * std::f32::consts::TAU * hz;
                let x = ((w.sin() + 0.5 * (2.0 * w + 0.4).sin() + 0.3 * (5.0 * w).sin()) * 0.55 * gain).clamp(-top, top);
                [x, x]
            })
            .collect()
    }
    fn spots(x: &[f32]) -> Vec<Spot> {
        let mut f = Finder::default();
        // 切成零碎的塊餵：跨過塊的平頂也要算到
        x.chunks(998).for_each(|c| f.feed(c));
        f.spots()
    }

    #[test]
    fn clean_is_clean() {
        for hz in [80.0, 120.0, 200.0, 300.0] {
            assert_eq!(spots(&voice(hz, 0.9, 1.0)), vec![], "{hz}");
            let sine: Vec<f32> = (0..SR).flat_map(|i| [(i as f32 / SR as f32 * std::f32::consts::TAU * hz).sin() * 0.95; 2]).collect();
            assert_eq!(spots(&sine), vec![], "純音 {hz}");
        }
        assert_eq!(spots(&[0.0; 9600]), vec![]);
    }

    #[test]
    fn flat_tops_are_found_even_when_turned_down() {
        for (gain, top, down) in [(1.6, 1.0, 1.0), (2.5, 1.0, 0.5)] {
            let x: Vec<f32> = voice(150.0, gain, top).iter().map(|v| v * down).collect();
            let s = spots(&x);
            assert_eq!(s.len(), 1, "{gain}");
            assert!(s[0].tops > 50 && s[0].end_ms > 900.0);
        }
    }

    #[test]
    fn far_apart_is_two_spots_and_a_lone_top_is_none() {
        let hot = &voice(150.0, 2.0, 1.0)[..9600];
        let mut x = hot.to_vec();
        x.extend([0.0; 2 * 48_000]);
        x.extend(hot);
        let s = spots(&x);
        assert_eq!(s.len(), 2);
        assert!((s[1].start_ms - 1100.0).abs() < 20.0);
        assert_eq!(spots(&[vec![0.0; 100], vec![0.9; 40], vec![0.0; 100]].concat()), vec![]);
    }
}
