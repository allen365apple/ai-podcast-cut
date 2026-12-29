// 最後更新：2026-12-29 17:28（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：音效獨立：總音量只推錄音，外加的音樂音效照自己設的大小
//! 聲音面板的原生這一半：量測，以及輸出時把整集算完。
//! 運算本身在 `sound-dsp`，播放器（`src/sound/rack.ts`）用的是同一份，所以聽到的就是輸出的。
//!
//! 一集很長，所以切成好幾段同時算。每一段都從前面幾秒開始暖身，接起來跟一口氣算完一樣。
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::OnceLock;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use sound_dsp::{noise_profile, Chain, Curve, Master, Meter, Params, PARAM_LEN};

use crate::error::{AppError, AppResult};
use crate::pcm::{Reader, SR};
use crate::timeline::{MixClip, Mixer, Point};

const FS: f32 = SR as f32;
/// 一次處理多少。0.1 秒剛好是響度計的一格，分段量才會跟一口氣量完一樣。
const STEP: usize = SR as usize / 10;
const SEC: u64 = SR as u64;
/// 輸出時每一段先暖身多久。
const WARM: u64 = SEC * 10;
/// 量測只抽樣，暖身短一點。
const PROBE_WARM: u64 = SEC * 3 / 2;
/// 沒有上限（只想量，不要壓）。
const OPEN: f32 = 60.0;

/// 面板的設定。數字的意思在 `sound_dsp::Params`。
#[derive(Debug, Clone, Default, Deserialize)]
pub struct SoundPlan {
    /// 空的 = 全部關掉。
    #[serde(default)]
    pub params: Vec<f32>,
    /// 逐段音量，位置是成品時間。
    #[serde(default)]
    pub level: Vec<Point>,
}

/// 人聲從哪裡來。
pub enum Voice<'a> {
    Clips(Mixer<'a>),
    /// 範圍濾波做完的暫存檔。
    File(Reader),
}

impl Voice<'_> {
    fn read(&mut self, at: u64, l: &mut [f32], r: &mut [f32]) -> AppResult<()> {
        match self {
            Voice::Clips(m) => m.mix(at, l, r),
            Voice::File(f) => {
                let mut b = vec![0f32; l.len() * 2];
                f.read(at as i64, &mut b)?;
                for (i, s) in b.chunks_exact(2).enumerate() {
                    l[i] = s[0];
                    r[i] = s[1];
                }
                Ok(())
            }
        }
    }
}

/// 外加的音樂、音效。不處理、也不跟著總音量，最後才加進去。
pub fn beds_of<'a>(clips: &'a [MixClip], files: &'a HashMap<String, PathBuf>) -> AppResult<Option<Mixer<'a>>> {
    let beds: Vec<_> = clips.iter().filter(|c| c.bed).collect();
    Ok(if beds.is_empty() { None } else { Some(Mixer::open(beds, files)?) })
}

/// 要算的這一集。
pub struct Show<'a> {
    pub clips: &'a [MixClip],
    pub files: &'a HashMap<String, PathBuf>,
    pub ch: usize,
    pub total: u64,
    pub sound: &'a SoundPlan,
    pub noise: Vec<f32>,
    /// 有做範圍濾波時，人聲改讀這個檔。
    pub voice: Option<PathBuf>,
}

impl<'a> Show<'a> {
    fn voice(&self) -> AppResult<Voice<'a>> {
        Ok(match &self.voice {
            None => Voice::Clips(Mixer::open(self.clips.iter().filter(|c| !c.bed), self.files)?),
            Some(p) => Voice::File(Reader::open(p)?.ok_or_else(|| AppError::Invalid("讀不到處理過的聲音".into()))?),
        })
    }

    fn params(&self) -> Params {
        Params::from_slice(if self.sound.params.is_empty() { &[0.0; PARAM_LEN] } else { &self.sound.params })
    }

    fn curve(&self) -> Curve {
        Curve::new(FS, self.sound.level.iter().map(|p| (p.ms, p.db)))
    }

    /// 處理好的人聲 [from, to)，一塊一塊交給 put（還沒調總音量，也還沒加上音樂音效）。單聲道的 r 是空的。
    fn run(&self, from: u64, to: u64, warm: u64, cancel: &AtomicBool, mut put: impl FnMut(&[f32], &[f32]) -> AppResult<()>) -> AppResult<()> {
        let mut voice = self.voice()?;
        let (mut chain, mut curve) = (Chain::new(FS, self.ch, self.params(), &self.noise), self.curve());
        let (mut l, mut r, mut level) = (vec![0f32; STEP], vec![0f32; STEP], vec![0f32; STEP]);
        let late = Chain::LATENCY as u64;
        // 出來的比進去的晚 late 格：at 是「進去」的位置
        let mut at = from.saturating_sub(warm);
        while at < to + late {
            if cancel.load(Ordering::Relaxed) {
                return Err(AppError::Canceled);
            }
            let n = (to + late - at).min(STEP as u64) as usize;
            voice.read(at, &mut l[..n], &mut r[..n])?;
            curve.fill(at as f64, &mut level[..n]);
            fold(self.ch, &mut l[..n], &r[..n]);
            chain.process(&mut l[..n], if self.ch == 1 { &mut [] } else { &mut r[..n] }, &level[..n]);
            // 這一塊裡，成品 [from, to) 佔哪些
            let skip = (from + late).saturating_sub(at).min(n as u64) as usize;
            if skip < n {
                put(&l[skip..n], if self.ch == 1 { &[] } else { &r[skip..n] })?;
            }
            at += n as u64;
        }
        Ok(())
    }
}

/// 單聲道的節目：兩邊合成一軌。
fn fold(ch: usize, l: &mut [f32], r: &[f32]) {
    if ch == 1 {
        l.iter_mut().zip(r).for_each(|(a, b)| *a = (*a + b) / 2.0);
    }
}

fn add(a: &mut [f32], b: &[f32]) {
    a.iter_mut().zip(b).for_each(|(x, y)| *x += y);
}

/// 人聲照總音量推，再加上音樂音效（從成品第 at 格開始）。之後只剩限幅器。
fn mixdown(ch: usize, gain_db: f64, beds: &mut Option<Mixer>, at: u64, l: &mut [f32], r: &mut [f32]) -> AppResult<()> {
    let gain = 10f32.powf(gain_db.clamp(-60.0, 60.0) as f32 / 20.0);
    l.iter_mut().chain(r.iter_mut()).for_each(|v| *v *= gain);
    if let Some(b) = beds {
        let (mut bl, mut br) = (vec![0f32; l.len()], vec![0f32; l.len()]);
        b.mix(at, &mut bl, &mut br)?;
        fold(ch, &mut bl, &br);
        add(l, &bl);
        add(r, &br);
    }
    Ok(())
}

/// 把 n 件事分給各個核心做，照順序回結果。
fn spread<T: Send>(n: usize, job: impl Fn(usize) -> AppResult<T> + Sync) -> AppResult<Vec<T>> {
    let next = AtomicUsize::new(0);
    let done = Mutex::new(Vec::with_capacity(n));
    // 留兩個核心給播放與畫面
    let hands = std::thread::available_parallelism().map_or(4, |v| v.get()).saturating_sub(2).clamp(1, n.max(1));
    std::thread::scope(|s| {
        for _ in 0..hands {
            s.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                if i >= n {
                    break;
                }
                let r = job(i);
                let failed = r.is_err();
                done.lock().push((i, r));
                if failed {
                    // 有一件失敗，其他的不用再開始
                    next.store(n, Ordering::Relaxed);
                }
            });
        }
    });
    let mut all = done.into_inner();
    all.sort_by_key(|x| x.0);
    all.into_iter().map(|x| x.1).collect()
}

/// 處理好、還沒調總音量的整集人聲，左右交錯的 f32。
pub struct Draft {
    path: PathBuf,
    ch: usize,
    total: u64,
}

impl Draft {
    /// 整集算完寫進 path。
    pub fn make(show: &Show, path: &Path, cancel: &AtomicBool, progress: impl Fn(f32) + Sync) -> AppResult<Draft> {
        let (ch, total) = (show.ch, show.total);
        File::create(path)?.set_len(total * ch as u64 * 4)?;
        let size = SEC * 60;
        let done = AtomicU64::new(0);
        spread(total.div_ceil(size) as usize, |i| {
            let (from, to) = (i as u64 * size, total.min((i as u64 + 1) * size));
            let mut f = std::fs::OpenOptions::new().write(true).open(path)?;
            f.seek(SeekFrom::Start(from * ch as u64 * 4))?;
            let mut f = std::io::BufWriter::with_capacity(1 << 20, f);
            show.run(from, to, WARM, cancel, |l, r| {
                f.write_all(&bytes(l, r))?;
                let n = done.fetch_add(l.len() as u64, Ordering::Relaxed) + l.len() as u64;
                progress(n as f32 / total as f32 * 100.0);
                Ok(())
            })?;
            Ok(f.flush()?)
        })?;
        Ok(Draft { path: path.to_path_buf(), ch, total })
    }

    /// 從第 from 格開始，一塊一塊拿出來。
    fn read(&self, from: u64, to: u64, mut each: impl FnMut(&mut [f32], &mut [f32]) -> AppResult<()>) -> AppResult<()> {
        let mut f = std::io::BufReader::with_capacity(1 << 20, File::open(&self.path)?);
        f.seek(SeekFrom::Start(from * self.ch as u64 * 4))?;
        let mut raw = vec![0u8; STEP * self.ch * 4];
        let mut at = from;
        while at < to {
            let n = (to - at).min(STEP as u64) as usize;
            let raw = &mut raw[..n * self.ch * 4];
            f.read_exact(raw)?;
            let v: Vec<f32> = raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
            let (mut l, mut r) = if self.ch == 1 { (v, vec![]) } else { (v.iter().step_by(2).copied().collect(), v.iter().skip(1).step_by(2).copied().collect()) };
            each(&mut l, &mut r)?;
            at += n as u64;
        }
        Ok(())
    }

    fn loudness(&self, gain_db: f32, ceiling_db: f32, cancel: &AtomicBool) -> AppResult<Loud> {
        let size = SEC * 60;
        Loud::sum(self.ch, spread(self.total.div_ceil(size) as usize, |i| {
            let from = i as u64 * size;
            let warm = from.saturating_sub(SEC);
            let mut m = Master::new(FS, self.ch, gain_db, ceiling_db);
            let mut at = warm;
            self.read(warm, self.total.min(from + size), |l, r| {
                if cancel.load(Ordering::Relaxed) {
                    return Err(AppError::Canceled);
                }
                if at == from {
                    m.meter.forget();
                }
                at += l.len() as u64;
                m.process(l, r);
                Ok(())
            })?;
            Ok(m)
        })?)
    }

    /// 要開多大聲，錄音才會剛好是目標響度。音樂音效不算在內，加了也不會動到人聲。
    pub fn solve(&self, target: f64, ceiling_db: f64, gentle: bool, cancel: &AtomicBool) -> AppResult<Fit> {
        solve(target, ceiling_db, gentle, 0.03, |g, c| self.loudness(g, c, cancel))
    }

    /// 調好總音量、加上音樂音效，照順序交給 put（左右交錯的 f32 bytes）。
    pub fn finish(&self, mut beds: Option<Mixer>, gain_db: f64, ceiling_db: f64, cancel: &AtomicBool, mut put: impl FnMut(Vec<u8>, f32) -> AppResult<()>) -> AppResult<Loud> {
        let mut m = Master::new(FS, self.ch, 0.0, ceiling_db as f32);
        let mut at = 0u64;
        // 限幅器會晚幾格出來：開頭丟掉那幾格，結尾用靜音推出來，長度才不會變
        let mut skip = m.latency();
        let mut out = 0u64;
        let mut push = |m: &mut Master, l: &mut [f32], r: &mut [f32]| -> AppResult<()> {
            m.process(l, r);
            let cut = skip.min(l.len());
            skip -= cut;
            out += (l.len() - cut) as u64;
            put(bytes(&l[cut..], r.get(cut..).unwrap_or(&[])), out as f32 / self.total as f32 * 100.0)
        };
        self.read(0, self.total, |l, r| {
            if cancel.load(Ordering::Relaxed) {
                return Err(AppError::Canceled);
            }
            mixdown(self.ch, gain_db, &mut beds, at, l, r)?;
            at += l.len() as u64;
            push(&mut m, l, r)
        })?;
        let n = m.latency();
        push(&mut m, &mut vec![0.0; n], &mut vec![0.0; if self.ch == 1 { 0 } else { n }])?;
        Loud::sum(self.ch, vec![m])
    }
}

fn bytes(l: &[f32], r: &[f32]) -> Vec<u8> {
    if r.is_empty() {
        l.iter().flat_map(|v| v.to_le_bytes()).collect()
    } else {
        l.iter().zip(r).flat_map(|(a, b)| [*a, *b]).flat_map(f32::to_le_bytes).collect()
    }
}

/// 量出來的響度。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Loud {
    pub lufs: f64,
    pub true_peak: f64,
    /// 限幅器壓最多的一次（0 或負值）。
    pub limited_db: f64,
}

impl Loud {
    fn sum(ch: usize, parts: Vec<Master>) -> AppResult<Loud> {
        let mut all = Meter::new(FS, ch);
        let (mut peak, mut cut) = (-120f32, 0f32);
        for mut m in parts {
            all.add(&m.meter);
            peak = peak.max(m.true_peak_db());
            cut = cut.min(m.take_reduction());
        }
        Ok(Loud { lufs: all.integrated() as f64, true_peak: peak as f64, limited_db: cut as f64 })
    }
}

/// 要開多大聲，以及開了之後會是多大聲。
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Fit {
    pub gain_db: f64,
    /// 整集（含音樂音效）多大聲。
    pub lufs: f64,
    /// 只看錄音多大聲：對準目標看這個。
    pub voice_lufs: f64,
    pub true_peak: f64,
    pub limited_db: f64,
}

/// `loud(增益, 上限)` 回那樣的響度。gentle = 寧可小聲也不要碰到限幅器。close = 差多少 LU 以內就算到了。
fn solve(target: f64, ceiling_db: f64, gentle: bool, close: f64, loud: impl Fn(f32, f32) -> AppResult<Loud>) -> AppResult<Fit> {
    let raw = loud(0.0, OPEN)?;
    let fit = |gain_db: f64, l: Loud| Fit { gain_db, lufs: l.lufs, voice_lufs: l.lufs, true_peak: l.true_peak, limited_db: l.limited_db };
    if raw.lufs <= sound_dsp::SILENCE_LUFS as f64 {
        return Ok(fit(0.0, raw));
    }
    // 純加音量：響度跟峰值一起移動，不用再量
    let plain = |g: f64| fit(g, Loud { lufs: raw.lufs + g, true_peak: raw.true_peak + g, limited_db: 0.0 });
    let want = (target - raw.lufs).clamp(-60.0, 60.0);
    let room = ceiling_db - raw.true_peak;
    if gentle || want <= room {
        return Ok(plain(want.min(room)));
    }
    // 碰到限幅器之後，多開 1 dB 不會多 1 LU：照前兩次的斜率往上補。最多多開 12 dB，再多只會壓扁
    let mut before = (room, raw.lufs + room);
    let mut g = want;
    let mut best = fit(g, loud(g as f32, ceiling_db as f32)?);
    for _ in 0..4 {
        let miss = target - best.lufs;
        if miss.abs() < close {
            break;
        }
        let slope = ((best.lufs - before.1) / (g - before.0)).clamp(0.2, 1.0);
        before = (g, best.lufs);
        g = (g + miss / slope).min(want + 12.0);
        if (g - before.0).abs() < 0.01 {
            break;
        }
        best = fit(g, loud(g as f32, ceiling_db as f32)?);
    }
    Ok(best)
}

/// 這份錄音安靜時的頻譜。播放跟輸出都問這裡，兩邊才會減一樣多。量不到（整份沒有安靜的地方）回空的。
pub fn noise_of(path: &Path, ch: usize) -> AppResult<Vec<f32>> {
    type Known = Mutex<HashMap<(PathBuf, usize, u64), Vec<f32>>>;
    static M: OnceLock<Known> = OnceLock::new();
    let mut f = Reader::open(path)?.ok_or_else(|| AppError::Invalid("讀不到聲音".into()))?;
    let key = (path.to_path_buf(), ch, f.frames());
    if let Some(v) = M.get_or_init(Default::default).lock().get(&key) {
        return Ok(v.clone());
    }
    // 平均抽 10 分鐘
    let one = SEC * 4;
    let n = (f.frames().div_ceil(one)).clamp(1, 150);
    let gap = f.frames().saturating_sub(one) / (n - 1).max(1);
    let mut parts = Vec::new();
    for i in 0..n {
        let mut b = vec![0f32; one as usize * 2];
        f.read((i * gap) as i64, &mut b)?;
        let mut l: Vec<f32> = b.iter().step_by(2).copied().collect();
        let mut r: Vec<f32> = b.iter().skip(1).step_by(2).copied().collect();
        fold(ch, &mut l, &r);
        if ch == 1 {
            r.clear();
        }
        parts.push((l, r));
    }
    let v = noise_profile(parts.iter().map(|(l, r)| (l.as_slice(), r.as_slice()))).unwrap_or_default();
    M.get_or_init(Default::default).lock().insert(key, v.clone());
    Ok(v)
}

/// 抽樣的位置：平均分布，最多 many 段、每段 one 格。短的節目就整份量。
fn windows(total: u64, one: u64, many: u64) -> Vec<(u64, u64)> {
    if total <= one * many {
        return (0..total.div_ceil(one)).map(|i| (i * one, total.min((i + 1) * one))).collect();
    }
    (0..many).map(|i| (total - one) * i / (many - 1)).map(|a| (a, a + one)).collect()
}

/// 用這組設定，要開多大聲才會到目標。抽樣量的，一秒內回來；輸出時會整集重算。
/// 給了 gain_db 就不算，只回那樣會是多大聲。
pub fn measure(show: &Show, target: f64, ceiling_db: f64, gain_db: Option<f64>) -> AppResult<Fit> {
    let never = AtomicBool::new(false);
    // 真的一集（90 分鐘）量起來，跟整集算完差 0.3 dB 以內
    let at = windows(show.total, SEC * 3, 150);
    let parts = spread(at.len(), |i| {
        let (from, to) = at[i];
        let (mut l, mut r) = (Vec::with_capacity((to - from) as usize), Vec::new());
        show.run(from, to, PROBE_WARM, &never, |a, b| {
            l.extend_from_slice(a);
            r.extend_from_slice(b);
            Ok(())
        })?;
        Ok((l, r))
    })?;
    let loud = |g: f32, c: f32| {
        Loud::sum(show.ch, spread(parts.len(), |i| {
            let mut m = Master::new(FS, show.ch, g, c);
            let (mut l, mut r) = parts[i].clone();
            m.process(&mut l, &mut r);
            Ok(m)
        })?)
    };
    let fit = match gain_db {
        None => solve(target, ceiling_db, false, 0.1, loud)?,
        Some(g) => loud(g as f32, ceiling_db as f32).map(|l| Fit { gain_db: g, lufs: l.lufs, voice_lufs: l.lufs, true_peak: l.true_peak, limited_db: l.limited_db })?,
    };
    if !show.clips.iter().any(|c| c.bed) {
        return Ok(fit);
    }
    // 音樂音效不影響總音量開多少，但整集實際多大聲要算進去
    let all = Loud::sum(show.ch, spread(parts.len(), |i| {
        let mut m = Master::new(FS, show.ch, 0.0, ceiling_db as f32);
        let (mut l, mut r) = parts[i].clone();
        mixdown(show.ch, fit.gain_db, &mut beds_of(show.clips, show.files)?, at[i].0, &mut l, &mut r)?;
        m.process(&mut l, &mut r);
        Ok(m)
    })?)?;
    Ok(Fit { lufs: all.lufs, true_peak: all.true_peak, limited_db: all.limited_db, ..fit })
}

/// 人聲的五段：低、中低、中（當基準）、中高、高。跟 src/sound/spec.ts 的說明同一張表；
/// 頭尾和中間兩段各對到 EQ 的一個點（120 / 300 / 3500 / 10k Hz）。
pub const TONE_HZ: [(f64, f64); 5] = [(80.0, 200.0), (200.0, 500.0), (500.0, 2000.0), (2000.0, 5000.0), (5000.0, 12_000.0)];
/// 量音色用的視窗（一格 50 毫秒 = 2400 點，取前 2048 點）。
const TONE_N: usize = 2048;

/// 一小格聲音在五段各有多少能量（線性）。立體聲先合成一軌。
fn tone_of(l: &[f32], r: &[f32], re: &mut [f64], im: &mut [f64]) -> [f64; 5] {
    for i in 0..TONE_N {
        let v = if r.is_empty() { l[i] as f64 } else { (l[i] as f64 + r[i] as f64) / 2.0 };
        // Hann 視窗
        re[i] = v * (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / TONE_N as f64).cos());
        im[i] = 0.0;
    }
    crate::spectrum::fft_in_place(re, im);
    let hz = FS as f64 / TONE_N as f64;
    TONE_HZ.map(|(a, b)| ((a / hz).ceil() as usize..(b / hz).ceil() as usize).map(|k| re[k] * re[k] + im[k] * im[k]).sum())
}

/// 說話時每一段的平均能量，扣掉沒人說話時的（底噪會把高音那段灌水）。回 dB。
fn tone_db(talk: [f64; 5], quiet: [f64; 5]) -> [f64; 5] {
    // 最多扣到剩一成：整段幾乎都是雜音的話，量到的也不可靠，別扣成負的
    std::array::from_fn(|i| 10.0 * ((talk[i] - quiet[i]).max(talk[i] * 0.1) + 1e-20).log10())
}

/// 自動調整要知道的幾件事。
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Heard {
    /// 沒人說話時多大聲（dBFS，切掉低頻之後的平均音量）。
    pub floor_db: f64,
    /// 說話時的平均音量，跟 floor_db 同一把尺。
    pub voice_db: f64,
    /// 說話平穩的地方，壓縮器看到的音量（峰值）。
    pub steady_db: f64,
    /// 每一小段說話的大小聲差多少（dB）。
    pub spread_db: f64,
    /// 說話的音色：TONE_HZ 五段各有多少能量（dB，只有彼此的差有意義）。EQ 的建議看這個。
    pub tone_db: [f64; 5],
}

pub fn listen(show: &Show) -> AppResult<Option<Heard>> {
    let at = windows(show.total, SEC * 6, 60);
    let slot = STEP / 2;
    // 只切低頻；壓縮器開著但比率 1，聲音不變、只看它量到多少
    let mut p = [0f32; PARAM_LEN];
    (p[0], p[3], p[5], p[6], p[7]) = (80.0, 1.0, 1.0, 10.0, 300.0);
    let params = Params::from_slice(&p);
    // （原本多大聲, 調過逐段音量之後壓縮器看到多少, 五段各多少能量），每 50 毫秒一格
    let rows = spread(at.len(), |i| {
        let (from, to) = at[i];
        let (mut voice, mut curve) = (show.voice()?, show.curve());
        let (mut raw, mut fixed) = (Chain::new(FS, show.ch, params, &[]), Chain::new(FS, show.ch, params, &[]));
        let mut rows = Vec::new();
        let (mut l, mut r, mut level) = (vec![0f32; slot], vec![0f32; slot], vec![0f32; slot]);
        let (mut re, mut im) = (vec![0f64; TONE_N], vec![0f64; TONE_N]);
        let mut t = from;
        while t + slot as u64 <= to {
            voice.read(t, &mut l, &mut r)?;
            curve.fill(t as f64, &mut level);
            fold(show.ch, &mut l, &r);
            let r = if show.ch == 1 { &mut [][..] } else { &mut r[..] };
            // 音色要量原本的聲音：下面那兩條會先切掉低頻
            let tone = tone_of(&l, r, &mut re, &mut im);
            let (mut l2, mut r2) = (l.clone(), r.to_vec());
            fixed.process(&mut l2, &mut r2, &level);
            raw.process(&mut l, r, &[]);
            let power: f64 = l.iter().chain(r.iter()).map(|v| (*v as f64).powi(2)).sum::<f64>() / (l.len() + r.len()) as f64;
            rows.push((10.0 * (power + 1e-12).log10(), fixed.take_readout().in_db as f64, tone));
            t += slot as u64;
        }
        // 開頭一格還沒暖身
        Ok(rows.split_off(1.min(rows.len())))
    })?;
    let pick = |v: &mut Vec<f64>, p: f64| {
        v.sort_by(f64::total_cmp);
        v.get(((v.len().max(1) - 1) as f64 * p).round() as usize).copied()
    };
    // 數位靜音（剪接留的空白）不算底噪
    let mut all: Vec<f64> = rows.iter().flatten().map(|x| x.0).filter(|v| *v > -100.0).collect();
    let (Some(floor), Some(top)) = (pick(&mut all, 0.05), pick(&mut all, 0.9)) else { return Ok(None) };
    let gate = floor + (top - floor) * 0.6;
    let talk = |r: &[(f64, f64, [f64; 5])]| -> Vec<(f64, f64)> { r.iter().filter(|x| x.0 > gate).map(|x| (x.0, x.1)).collect() };
    // 五段的平均能量：說話的格子，和安靜的格子（底噪附近 3 dB 內）
    let mean = |keep: &dyn Fn(f64) -> bool| -> [f64; 5] {
        let (mut sum, mut n) = ([0f64; 5], 0usize);
        for x in rows.iter().flatten().filter(|x| keep(x.0)) {
            (0..5).for_each(|i| sum[i] += x.2[i]);
            n += 1;
        }
        sum.map(|v| v / n.max(1) as f64)
    };
    let tone = tone_db(mean(&|db| db > gate), mean(&|db| db > -100.0 && db <= floor + 3.0));
    let mut voice: Vec<f64> = rows.iter().flat_map(|r| talk(r)).map(|x| x.0).collect();
    let mut peaks: Vec<f64> = rows.iter().flat_map(|r| talk(r)).map(|x| x.1).collect();
    // 每 6 秒取一個「這段多大聲」，看段跟段差多少；說話不到半秒的不算
    let mut each: Vec<f64> = rows.iter().filter_map(|r| {
        let mut v: Vec<f64> = talk(r).iter().map(|x| x.1).collect();
        if v.len() < 10 { None } else { pick(&mut v, 0.5) }
    }).collect();
    let (Some(voice_db), Some(steady_db)) = (pick(&mut voice, 0.5), pick(&mut peaks, 0.5)) else { return Ok(None) };
    let spread_db = pick(&mut each, 0.9).unwrap_or(0.0) - pick(&mut each, 0.1).unwrap_or(0.0);
    Ok(Some(Heard { floor_db: floor, voice_db, steady_db, spread_db, tone_db: tone }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ON: [f32; PARAM_LEN] = [80.0, 10.0, 0.3, 1.0, -24.0, 4.0, 10.0, 300.0, 1.0, 120.0, 0.0, 0.7, 300.0, -2.0, 1.0, 3500.0, 2.0, 0.8, 10_000.0, 1.5, 0.7];

    /// 像說話的聲音：一陣一陣、大小聲不同，底下有雜音。
    fn speech(secs: usize, seed: u64) -> Vec<f32> {
        let mut x = seed;
        (0..secs * SR as usize)
            .flat_map(|i| {
                let t = i as f32 / FS;
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                let noise = ((x >> 40) as f32 / (1u64 << 23) as f32 - 1.0) * 0.003;
                let on = if t % 4.0 < 3.0 { (t * 9.0).sin().max(0.0) } else { 0.0 };
                let loud = if (t / 20.0) as usize % 2 == 0 { 0.12 } else { 0.3 };
                let v = on * loud * ((t * 900.0).sin() + (t * 2600.0).sin() * 0.4) + noise;
                [v, v * 0.9]
            })
            .collect()
    }

    struct Desk {
        dir: PathBuf,
        files: HashMap<String, PathBuf>,
        clips: Vec<MixClip>,
        total: u64,
    }

    impl Desk {
        fn new(name: &str, secs: usize) -> Desk {
            let dir = std::env::temp_dir().join(format!("aicut-sound-{name}-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let mut files = HashMap::new();
            for (k, seed) in [("voice", 7), ("music", 99)] {
                let p = dir.join(format!("{k}.wav"));
                let spec = hound::WavSpec { channels: 2, sample_rate: SR, bits_per_sample: 32, sample_format: hound::SampleFormat::Float };
                let mut w = hound::WavWriter::create(&p, spec).unwrap();
                speech(secs, seed).iter().for_each(|v| w.write_sample(*v).unwrap());
                w.finalize().unwrap();
                files.insert(k.to_string(), p);
            }
            let total = secs as u64 * SEC - 1234;
            let clip = |path: &str, out: u64, len: u64, gain_db: f64, bed: bool| MixClip { path: path.into(), src: 0, out, len, gain_db, fade_in: 240, fade_out: 240, linear_in: true, linear_out: true, points: vec![], bed };
            Desk { dir, files, clips: vec![clip("voice", 0, total, 0.0, false), clip("music", SEC * 5, SEC * 9, -12.0, true)], total }
        }

        fn show<'a>(&'a self, ch: usize, sound: &'a SoundPlan) -> Show<'a> {
            Show { clips: &self.clips, files: &self.files, ch, total: self.total, sound, noise: noise_of(&self.files["voice"], ch).unwrap(), voice: None }
        }
    }

    impl Drop for Desk {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn plan() -> SoundPlan {
        SoundPlan { params: ON.to_vec(), level: vec![Point { ms: 0.0, db: 4.0 }, Point { ms: 19_990.0, db: 4.0 }, Point { ms: 20_010.0, db: -4.0 }] }
    }

    fn floats(b: &[u8]) -> Vec<f32> {
        b.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect()
    }

    #[test]
    fn working_in_pieces_sounds_like_one_go() {
        let (desk, sound, go) = (Desk::new("pieces", 130), plan(), AtomicBool::new(false));
        for ch in [1, 2] {
            let show = desk.show(ch, &sound);
            let mut whole = Vec::new();
            show.run(0, show.total, 0, &go, |l, r| Ok(whole.extend(floats(&bytes(l, r))))).unwrap();
            let p = desk.dir.join(format!("draft-{ch}"));
            Draft::make(&show, &p, &go, |_| {}).unwrap();
            let parts = floats(&std::fs::read(&p).unwrap());
            assert_eq!((whole.len(), parts.len()), (desk.total as usize * ch, desk.total as usize * ch));
            let power = |f: &dyn Fn(usize) -> f32| 10.0 * ((0..whole.len()).map(|i| (f(i) as f64).powi(2)).sum::<f64>() / whole.len() as f64).log10();
            let (all, off) = (power(&|i| whole[i]), power(&|i| whole[i] - parts[i]));
            assert!(off < all - 60.0, "ch {ch}: {off} vs {all}");
        }
    }

    #[test]
    fn lands_on_the_target_and_keeps_the_length() {
        let (desk, sound, go) = (Desk::new("target", 70), plan(), AtomicBool::new(false));
        let show = desk.show(2, &sound);
        let d = Draft::make(&show, &desk.dir.join("draft"), &go, |_| {}).unwrap();
        // −11 一定會碰到限幅器
        for target in [-20.0, -14.0, -11.0] {
            let fit = d.solve(target, -2.0, false, &go).unwrap();
            let mut out = Vec::new();
            let loud = d.finish(beds_of(show.clips, show.files).unwrap(), fit.gain_db, -2.0, &go, |b, _| Ok(out.extend(b))).unwrap();
            assert_eq!(out.len() as u64, desk.total * 8);
            // 錄音自己剛好在目標；整集多了小聲的音樂，只差一點點
            assert!((fit.voice_lufs - target).abs() < 0.1 && (loud.lufs - target).abs() < 0.3, "{target}: {loud:?} {fit:?}");
            assert!(loud.true_peak < -1.9 && (target < -12.0 || loud.limited_db < -1.0), "{loud:?}");
            // 短的節目量測不用抽樣，播放跟輸出要開一樣大聲
            let live = measure(&show, target, -2.0, None).unwrap();
            assert!((live.gain_db - fit.gain_db).abs() < 0.15 && (live.lufs - loud.lufs).abs() < 0.15, "{live:?} {fit:?} {loud:?}");
        }
        let soft = d.solve(-11.0, -2.0, true, &go).unwrap();
        assert!(soft.lufs < -11.2 && soft.true_peak <= -1.99 && soft.limited_db == 0.0, "{soft:?}");
    }

    /// 總音量怎麼推，外加的音效都一樣大；而且加不加音效，錄音都一樣大。
    #[test]
    fn beds_keep_their_own_level() {
        let (desk, sound, go) = (Desk::new("beds", 30), plan(), AtomicBool::new(false));
        let only = |bed: bool| -> Vec<MixClip> { desk.clips.iter().filter(|c| c.bed == bed).cloned().collect() };
        let (voice, music) = (only(false), only(true));
        for ch in [1, 2] {
            let noise = noise_of(&desk.files["voice"], ch).unwrap();
            let render = |clips: &[MixClip], gain: f64, name: &str| -> Vec<f32> {
                let show = Show { clips, files: &desk.files, ch, total: desk.total, sound: &sound, noise: noise.clone(), voice: None };
                let d = Draft::make(&show, &desk.dir.join(format!("{name}-{ch}")), &go, |_| {}).unwrap();
                let mut out = Vec::new();
                d.finish(beds_of(show.clips, show.files).unwrap(), gain, 60.0, &go, |b, _| Ok(out.extend(b))).unwrap();
                floats(&out)
            };
            // 分軌輸出：音樂那個檔給多少總音量都一樣
            let bed = render(&music, 0.0, "m0");
            assert_eq!(bed, render(&music, 8.0, "m8"));
            assert!(bed.iter().any(|v| v.abs() > 0.01));
            for gain in [0.0, 8.0] {
                let (all, alone) = (render(&desk.clips, gain, "all"), render(&voice, gain, "voice"));
                let off = (0..all.len()).map(|i| (all[i] - alone[i] - bed[i]).abs()).fold(0f32, f32::max);
                assert!(off < 1e-5, "ch {ch} gain {gain}: {off}");
            }
            let fit = |clips: &[MixClip]| measure(&Show { clips, files: &desk.files, ch, total: desk.total, sound: &sound, noise: noise.clone(), voice: None }, -14.0, -2.0, None).unwrap();
            assert_eq!(fit(&desk.clips).gain_db, fit(&voice).gain_db);
        }
    }

    #[test]
    fn hears_the_room_and_the_voice() {
        let (desk, none) = (Desk::new("listen", 60), SoundPlan::default());
        let h = listen(&desk.show(2, &none)).unwrap().unwrap();
        assert!(h.floor_db < -48.0 && h.voice_db > -26.0 && h.steady_db > h.voice_db && h.spread_db > 5.0, "{h:?}");
        // 測試的聲音是 143 Hz 加上小 8 dB 的 414 Hz：低的那段最多，中低少一截，再上去幾乎沒有
        let t = h.tone_db;
        assert!(t[0] - t[1] > 5.0 && t[0] - t[1] < 11.0 && t[1] - t[2] > 15.0 && t[1] - t[4] > 15.0, "{t:?}");
        // 逐段音量拉平之後，忽大忽小要變少
        let even = SoundPlan { params: vec![], level: vec![Point { ms: 0.0, db: 8.0 }, Point { ms: 19_990.0, db: 8.0 }, Point { ms: 20_010.0, db: 0.0 }, Point { ms: 39_990.0, db: 0.0 }, Point { ms: 40_010.0, db: 8.0 }] };
        assert!(listen(&desk.show(2, &even)).unwrap().unwrap().spread_db < 2.0);
    }

    #[test]
    fn tone_lands_in_the_right_band_and_ignores_the_noise_floor() {
        let (mut re, mut im) = (vec![0f64; TONE_N], vec![0f64; TONE_N]);
        let sine = |hz: f32| -> Vec<f32> { (0..TONE_N).map(|i| (i as f32 / FS * hz * std::f32::consts::TAU).sin() * 0.3).collect() };
        for (hz, band) in [(120.0, 0), (300.0, 1), (1000.0, 2), (3500.0, 3), (8000.0, 4)] {
            let t = tone_of(&sine(hz), &[], &mut re, &mut im);
            let top = (0..5).max_by(|a, b| t[*a].total_cmp(&t[*b])).unwrap();
            assert_eq!(top, band, "{hz} Hz {t:?}");
            assert!((0..5).filter(|i| *i != band).all(|i| t[i] < t[band] / 100.0), "{hz} Hz 漏到別段 {t:?}");
        }
        // 立體聲：兩邊合起來量
        let (a, b) = (sine(300.0), sine(3500.0));
        let both = tone_of(&a, &b, &mut re, &mut im);
        assert!((10.0 * (both[1] / both[3]).log10()).abs() < 1.0, "{both:?}");
        // 高音那段有一半是嘶聲：扣掉；整段都是嘶聲：最多扣到剩一成
        let db = tone_db([8.0, 8.0, 8.0, 8.0, 8.0], [0.0, 0.0, 0.0, 4.0, 8.0]);
        assert!((db[0] - db[3] - 3.01).abs() < 0.01 && (db[0] - db[4] - 10.0).abs() < 0.01, "{db:?}");
    }

    /// 拿真的錄音看「聽一遍」量到什麼（只讀）：AICUT_REAL=檔案 cargo test real_listen -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_listen() {
        let path = PathBuf::from(std::env::var("AICUT_REAL").unwrap());
        let total = Reader::open(&path).unwrap().unwrap().frames();
        let files = HashMap::from([("a".to_string(), path)]);
        let clips = vec![MixClip { path: "a".into(), src: 0, out: 0, len: total, gain_db: 0.0, fade_in: 0, fade_out: 0, linear_in: true, linear_out: true, points: vec![], bed: false }];
        let none = SoundPlan::default();
        let h = listen(&Show { clips: &clips, files: &files, ch: 2, total, sound: &none, noise: vec![], voice: None }).unwrap().unwrap();
        println!("{h:?}");
        println!("相對中段：{:?}", h.tone_db.map(|v| ((v - h.tone_db[2]) * 10.0).round() / 10.0));
    }

    /// 拿真的錄音量速度與抽樣誤差：AICUT_REAL=檔案 cargo test --release real_episode -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_episode() {
        let path = PathBuf::from(std::env::var("AICUT_REAL").unwrap());
        let total = Reader::open(&path).unwrap().unwrap().frames();
        let files = HashMap::from([("a".to_string(), path.clone())]);
        let clips = vec![MixClip { path: "a".into(), src: 0, out: 0, len: total, gain_db: 0.0, fade_in: 0, fade_out: 0, linear_in: true, linear_out: true, points: vec![], bed: false }];
        let go = AtomicBool::new(false);
        let mut t = std::time::Instant::now();
        let mut lap = |s: &str| {
            println!("{s}: {:.2} s", t.elapsed().as_secs_f64());
            t = std::time::Instant::now();
        };
        let noise = noise_of(&path, 2).unwrap();
        lap("noise");
        let none = SoundPlan::default();
        let h = listen(&Show { clips: &clips, files: &files, ch: 2, total, sound: &none, noise: vec![], voice: None }).unwrap().unwrap();
        lap("listen");
        println!("{h:?}");
        let mut p = ON;
        p[4] = h.steady_db as f32 - 2.0;
        let sound = SoundPlan { params: p.to_vec(), level: vec![] };
        let show = Show { clips: &clips, files: &files, ch: 2, total, sound: &sound, noise, voice: None };
        let live = measure(&show, -14.0, -2.0, None).unwrap();
        lap("measure");
        let tmp = std::env::temp_dir().join("aicut-real.f32");
        let d = Draft::make(&show, &tmp, &go, |_| {}).unwrap();
        lap("draft");
        let fit = d.solve(-14.0, -2.0, false, &go).unwrap();
        lap("solve");
        let loud = d.finish(beds_of(show.clips, show.files).unwrap(), fit.gain_db, -2.0, &go, |_, _| Ok(())).unwrap();
        lap("finish");
        println!("live {live:?}\nfull {fit:?}\nfile {loud:?}");
        std::fs::remove_file(&tmp).unwrap();
    }
}
