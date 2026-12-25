// 最後更新：2026-12-26 04:40（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：照片段清單混音輸出
//! 時間軸輸出：每個片段讀自己的來源、乘上自己的音量曲線、疊到成品的位置。
//!
//! 前端 `src/engine/mix.ts` 把軌道編成這份清單，播放引擎（`src/engine/render.ts`）
//! 用同一套算式邊播邊混，所以聽到的就是輸出的。改這裡的算式要兩邊一起改。
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Deserialize;

use crate::error::{AppError, AppResult};
use crate::mix::OverlayPoint;
use crate::pcm::{Reader, SR};

const BLOCK: usize = 8192;

#[derive(Debug, Clone, Deserialize)]
pub struct MixClip {
    pub path: String,
    /// 來源的第幾格開始。交叉淡化借用的部分可能從負的開始（那裡是靜音）。
    pub src: i64,
    /// 放在成品的第幾格。
    pub out: u64,
    pub len: u64,
    #[serde(default)]
    pub gain_db: f64,
    /// 淡入、淡出的長度（格）；linear 是直線，不然是等功率（交叉淡化用）。
    #[serde(default)]
    pub fade_in: u64,
    #[serde(default)]
    pub fade_out: u64,
    #[serde(default)]
    pub linear_in: bool,
    #[serde(default)]
    pub linear_out: bool,
    /// 音量曲線：離片段開頭幾毫秒、加減幾 dB。
    #[serde(default)]
    pub points: Vec<OverlayPoint>,
    /// 配樂、音效：不經過修聲與範圍濾波。
    #[serde(default)]
    pub bed: bool,
}

fn curve(p: f64, linear: bool) -> f64 {
    if linear {
        p
    } else {
        (p * std::f64::consts::FRAC_PI_2).sin()
    }
}

/// 片段的第 k 格要乘多少。`seg` 是目前走到第幾個控制點，由呼叫端留著（一路往前走，不用每格重找）。
fn gain(c: &MixClip, k: u64, seg: &mut usize) -> f64 {
    let mut db = c.gain_db;
    if let (Some(first), Some(last)) = (c.points.first(), c.points.last()) {
        let ms = k as f64 * 1000.0 / SR as f64;
        while *seg + 1 < c.points.len() && c.points[*seg + 1].ms <= ms {
            *seg += 1;
        }
        db += if ms <= first.ms {
            first.db
        } else if ms >= last.ms {
            last.db
        } else {
            let (a, b) = (&c.points[*seg], &c.points[*seg + 1]);
            a.db + (b.db - a.db) * (ms - a.ms) / (b.ms - a.ms)
        };
    }
    let mut g = if db <= -90.0 { 0.0 } else { 10f64.powf(db / 20.0) };
    if k < c.fade_in {
        g *= curve((k as f64 + 0.5) / c.fade_in as f64, c.linear_in);
    }
    let left = c.len - k;
    if left <= c.fade_out {
        g *= curve((left as f64 - 0.5) / c.fade_out as f64, c.linear_out);
    }
    g
}

pub fn total_frames(clips: &[MixClip]) -> u64 {
    clips.iter().map(|c| c.out + c.len).max().unwrap_or(0)
}

/// 把片段疊到 base（沒有就是靜音）上面，寫成 total 格的浮點 WAV。
pub fn render(clips: &[&MixClip], files: &HashMap<String, PathBuf>, base: Option<&Path>, total: u64, ch: usize, out: &Path, cancel: &AtomicBool, mut progress: impl FnMut(f32)) -> AppResult<()> {
    let io = |e: hound::Error| AppError::Io(format!("混音失敗：{e}"));
    let mut order: Vec<&MixClip> = clips.iter().copied().filter(|c| c.len > 0).collect();
    order.sort_by_key(|c| c.out);
    let mut readers: HashMap<&str, Reader> = HashMap::new();
    for c in &order {
        if !readers.contains_key(c.path.as_str()) {
            let p = files.get(&c.path).ok_or_else(|| AppError::Invalid(format!("沒有準備這個檔案：{}", c.path)))?;
            readers.insert(&c.path, Reader::open(p)?.ok_or_else(|| AppError::Invalid(format!("讀不到聲音：{}", c.path)))?);
        }
    }
    let mut base = base.map(hound::WavReader::open).transpose().map_err(io)?;
    let mut under = base.as_mut().map(|r| r.samples::<f32>());
    let spec = hound::WavSpec { channels: ch as u16, sample_rate: SR, bits_per_sample: 32, sample_format: hound::SampleFormat::Float };
    let mut w = hound::WavWriter::new(std::io::BufWriter::with_capacity(1 << 20, std::fs::File::create(out)?), spec).map_err(io)?;

    let mut sum = vec![0f64; BLOCK * 2];
    let mut buf = vec![0f32; BLOCK * 2];
    let mut active: Vec<(&MixClip, usize)> = Vec::new();
    let mut next = 0;
    let mut t = 0u64;
    let mut shown = -1.0;
    while t < total {
        if cancel.load(Ordering::Relaxed) {
            return Err(AppError::Canceled);
        }
        let n = (total - t).min(BLOCK as u64);
        sum.fill(0.0);
        while next < order.len() && order[next].out < t + n {
            active.push((order[next], 0));
            next += 1;
        }
        for (c, seg) in active.iter_mut() {
            let from = c.out.max(t);
            let to = (c.out + c.len).min(t + n);
            if to <= from {
                continue;
            }
            let part = &mut buf[..(to - from) as usize * 2];
            readers.get_mut(c.path.as_str()).expect("opened above").read(c.src + (from - c.out) as i64, part)?;
            let at = (from - t) as usize * 2;
            for (i, f) in part.chunks_exact(2).enumerate() {
                let g = gain(c, from - c.out + i as u64, seg);
                sum[at + i * 2] += f[0] as f64 * g;
                sum[at + i * 2 + 1] += f[1] as f64 * g;
            }
        }
        active.retain(|(c, _)| c.out + c.len > t + n);
        for f in sum[..n as usize * 2].chunks_exact(2) {
            let mut put = |v: f64| -> AppResult<()> {
                let b = match under.as_mut().and_then(|s| s.next()) {
                    Some(r) => r.map_err(io)?,
                    None => 0.0,
                };
                w.write_sample(b + v as f32).map_err(io)
            };
            if ch == 1 {
                put((f[0] + f[1]) / 2.0)?;
            } else {
                put(f[0])?;
                put(f[1])?;
            }
        }
        t += n;
        let pct = t as f32 / total as f32 * 100.0;
        if pct - shown >= 1.0 {
            shown = pct;
            progress(pct);
        }
    }
    w.finalize().map_err(io)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clip(src: i64, out: u64, len: u64) -> MixClip {
        MixClip { path: "a".into(), src, out, len, gain_db: 0.0, fade_in: 0, fade_out: 0, linear_in: false, linear_out: false, points: vec![], bed: false }
    }

    /// 來源第 n 格的值是 n / 1000（左）與它的負值（右）。
    fn run(clips: &[MixClip], total: u64, ch: usize) -> Vec<f32> {
        let dir = std::env::temp_dir();
        let id = format!("{}-{:?}", std::process::id(), std::thread::current().id()).replace(['(', ')'], "");
        let (src, out) = (dir.join(format!("tl-src-{id}.wav")), dir.join(format!("tl-out-{id}.wav")));
        let spec = hound::WavSpec { channels: 2, sample_rate: SR, bits_per_sample: 32, sample_format: hound::SampleFormat::Float };
        let mut w = hound::WavWriter::create(&src, spec).unwrap();
        for n in 0..20_000 {
            w.write_sample(n as f32 / 1000.0).unwrap();
            w.write_sample(-n as f32 / 1000.0).unwrap();
        }
        w.finalize().unwrap();
        let files = HashMap::from([("a".to_string(), src.clone())]);
        render(&clips.iter().collect::<Vec<_>>(), &files, None, total, ch, &out, &AtomicBool::new(false), |_| {}).unwrap();
        let v = hound::WavReader::open(&out).unwrap().samples::<f32>().map(|s| s.unwrap()).collect();
        std::fs::remove_file(&src).unwrap();
        std::fs::remove_file(&out).unwrap();
        v
    }

    #[test]
    fn clips_land_on_the_exact_frame_in_any_order() {
        // 跨過好幾個區塊，而且第二段在來源裡比第一段早
        let v = run(&[clip(15_000, 0, 4000), clip(0, 4000, 12_000)], 17_000, 2);
        assert_eq!(v.len(), 34_000);
        assert_eq!((v[0], v[1]), (15.0, -15.0));
        assert_eq!(v[3999 * 2], 18.999);
        assert_eq!(v[4000 * 2], 0.0);
        assert_eq!(v[15_999 * 2], 11.999);
        assert_eq!(v[16_000 * 2], 0.0);
    }

    #[test]
    fn crossfade_keeps_power_and_mono_averages() {
        let (mut a, mut b) = (clip(0, 0, 100), clip(0, 50, 100));
        a.fade_out = 50;
        b.fade_in = 50;
        let mut s = 0;
        for k in 0..50 {
            let (x, y) = (gain(&a, 50 + k, &mut s), gain(&b, k, &mut s));
            assert!((x * x + y * y - 1.0).abs() < 1e-9);
        }
        assert_eq!(run(&[clip(1000, 0, 10)], 10, 1), vec![0.0; 10]);
    }

    /// 前端 render.test.ts 用同一張表：兩邊算出來要一樣。
    #[test]
    fn gain_matches_the_player() {
        let mut c = clip(0, 0, 48_000);
        c.gain_db = -6.0;
        c.fade_in = 4800;
        c.fade_out = 9600;
        c.linear_out = true;
        c.points = vec![OverlayPoint { ms: 200.0, db: 0.0 }, OverlayPoint { ms: 450.0, db: -9.0 }, OverlayPoint { ms: 700.0, db: -90.0 }];
        for (k, want) in [(0, 0.0000820083), (2400, 0.3544509), (9600, 0.5011872), (15_600, 0.2985383), (21_600, 0.1778279), (40_000, 0.0)] {
            let g = gain(&c, k, &mut 0);
            assert!((g - want).abs() < 1e-6, "k={k} got {g}");
        }
        c.points.clear();
        assert!((gain(&c, 47_999, &mut 0) - 0.0000261035).abs() < 1e-9);
    }
}
