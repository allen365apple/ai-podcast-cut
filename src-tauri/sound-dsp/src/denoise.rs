// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
//! 降噪：切成 21 ms 的小段看頻譜，每個頻率自己判斷「這是人聲還是底噪」，底噪才壓。
//!
//! * 底噪有多大：一邊聽一邊追（Gerkmann & Hendriks 2012 的語音存在機率法），
//!   所以冷氣變大聲、換一段錄音都跟得上。
//! * 壓多少：Ephraim & Malah 的 log-MMSE，加上「最多壓 N dB」的地板。
//!   有地板，殘留的底噪聽起來是均勻的，不會變成一顆一顆的水聲。
use crate::fft::Fft;
use std::f32::consts::PI;

pub const FRAME: usize = 1024;
const HOP: usize = FRAME / 4;
pub const BINS: usize = FRAME / 2 + 1;

/// 假設有人聲時比底噪大多少（15 dB）。
const XI_H1: f32 = 31.622_776;
/// 平滑係數，換算成每 5.3 ms 一格。
const NOISE_KEEP: f32 = 0.93;
const SPP_KEEP: f32 = 0.965;
const DD_KEEP: f32 = 0.98;

pub struct Denoiser {
    ch: usize,
    fft: Fft,
    window: Vec<f32>,
    input: Vec<[f32; 2]>,
    ola: Vec<[f32; 2]>,
    at: usize,
    since: usize,
    re: Vec<f32>,
    im: Vec<f32>,
    noise: Vec<f32>,
    spp: Vec<f32>,
    prev: Vec<f32>,
    /// 還沒有底噪可用時，先聽幾段再開始壓。
    learning: usize,
    /// 最多壓到剩幾成。1 = 不做。
    floor: f32,
}

const LEARN: usize = 24;

/// 比這小聲的一段是數位靜音（剪掉、還沒開始的地方），不是底噪，不能拿來學。
const NOTHING: f32 = 1e-7;

impl Denoiser {
    pub fn new(ch: usize, amount_db: f32, noise: &[f32]) -> Self {
        let known = noise.len() == BINS && noise.iter().all(|v| v.is_finite() && *v >= 0.0);
        Denoiser {
            ch,
            fft: Fft::new(FRAME),
            window: window(),
            input: vec![[0.0; 2]; FRAME],
            ola: vec![[0.0; 2]; FRAME],
            at: 0,
            since: 0,
            re: vec![0.0; FRAME],
            im: vec![0.0; FRAME],
            noise: if known { noise.to_vec() } else { vec![0.0; BINS] },
            spp: vec![0.0; BINS],
            prev: vec![0.0; BINS],
            learning: if known { 0 } else { LEARN },
            floor: 10f32.powf(-amount_db.max(0.0) / 20.0),
        }
    }

    /// 關著也照樣延遲一格，開關才不會讓聲音跟配樂錯開。
    #[inline]
    pub fn run(&mut self, x: &mut [f32; 2]) {
        let dry = std::mem::replace(&mut self.input[self.at], *x);
        if self.floor >= 1.0 {
            self.at = (self.at + 1) % FRAME;
            *x = dry;
            return;
        }
        *x = std::mem::replace(&mut self.ola[self.at], [0.0; 2]);
        self.at = (self.at + 1) % FRAME;
        self.since += 1;
        if self.since == HOP {
            self.since = 0;
            self.frame();
        }
    }

    fn frame(&mut self) {
        for i in 0..FRAME {
            let v = self.input[(self.at + i) % FRAME];
            self.re[i] = v[0] * self.window[i];
            self.im[i] = v[1] * self.window[i];
        }
        self.fft.forward(&mut self.re, &mut self.im);

        let floor = self.floor;
        let scale = if self.ch == 2 { 0.25 } else { 0.5 };
        let empty = self.input.iter().all(|v| v[0].abs().max(v[1].abs()) < NOTHING);
        let learning = self.learning > 0 && !empty;
        for k in 0..if empty { 0 } else { BINS } {
            let m = (FRAME - k) % FRAME;
            // 兩個聲道的平均功率；同一個增益乘回去，左右的位置不會跑掉
            let p = (self.re[k] * self.re[k] + self.im[k] * self.im[k] + self.re[m] * self.re[m] + self.im[m] * self.im[m]) * scale + 1e-12;
            if learning {
                let n = (LEARN - self.learning) as f32;
                // 取最小的那幾段平均起來偏低，乘回來當起點，之後會自己修正
                self.noise[k] = if n == 0.0 { p } else { self.noise[k].min(p * 0.5 + self.noise[k] * 0.5) };
                continue;
            }
            let noise = self.noise[k].max(1e-12);
            let snr = p / noise;

            let mut spp = 1.0 / (1.0 + (1.0 + XI_H1) * (-snr * XI_H1 / (1.0 + XI_H1)).exp());
            self.spp[k] = SPP_KEEP * self.spp[k] + (1.0 - SPP_KEEP) * spp;
            if self.spp[k] > 0.99 {
                spp = spp.min(0.99);
            }
            self.noise[k] = NOISE_KEEP * noise + (1.0 - NOISE_KEEP) * ((1.0 - spp) * p + spp * noise);

            let gamma = snr.min(1000.0);
            let xi = (DD_KEEP * self.prev[k] + (1.0 - DD_KEEP) * (gamma - 1.0).max(0.0)).max(0.003);
            let v = xi * gamma / (1.0 + xi);
            let g = (xi / (1.0 + xi) * (0.5 * e1(v)).exp()).min(1.0);
            self.prev[k] = g * g * gamma;
            let g = g.max(floor);

            self.re[k] *= g;
            self.im[k] *= g;
            if m != k {
                self.re[m] *= g;
                self.im[m] *= g;
            }
        }
        if learning {
            self.learning -= 1;
        }
        self.fft.inverse(&mut self.re, &mut self.im);
        // 正弦窗進、正弦窗出、重疊 75%：加起來剛好是 2
        for i in 0..FRAME {
            let o = &mut self.ola[(self.at + i) % FRAME];
            let w = self.window[i] * 0.5;
            o[0] += self.re[i] * w;
            o[1] += self.im[i] * w;
        }
    }
}

fn window() -> Vec<f32> {
    (0..FRAME).map(|i| (PI * i as f32 / FRAME as f32).sin()).collect()
}

/// 量底噪：把一段一段錄音切成小格，拿最安靜的那些平均起來。
/// `chunks` 是幾段錄音的左右聲道（單聲道的右邊給空的）；回每個頻率的功率，與 [`Denoiser`] 用的是同一種單位。
pub fn noise_profile<'a>(chunks: impl IntoIterator<Item = (&'a [f32], &'a [f32])>) -> Option<Vec<f32>> {
    let (fft, win) = (Fft::new(FRAME), window());
    let mut frames: Vec<(f32, Vec<f32>)> = Vec::new();
    for (l, r) in chunks {
        let scale = if r.is_empty() { 0.5 } else { 0.25 };
        for at in (0..(l.len() + 1).saturating_sub(FRAME)).step_by(FRAME) {
            let take = |x: &[f32]| -> Vec<f32> { x.get(at..at + FRAME).map_or(vec![0.0; FRAME], |f| f.iter().zip(&win).map(|(a, b)| a * b).collect()) };
            let (mut re, mut im) = (take(l), take(r));
            if re.iter().chain(&im).all(|v| v.abs() < NOTHING) {
                continue;
            }
            fft.forward(&mut re, &mut im);
            let p: Vec<f32> = (0..BINS)
                .map(|k| {
                    let m = (FRAME - k) % FRAME;
                    (re[k] * re[k] + im[k] * im[k] + re[m] * re[m] + im[m] * im[m]) * scale
                })
                .collect();
            // 用 300 Hz 以上比安靜：低頻的隆隆聲忽大忽小，會挑錯
            frames.push((p[6..].iter().sum(), p));
        }
    }
    frames.sort_by(|a, b| a.0.total_cmp(&b.0));
    // 最安靜的 5%，但不要最前面那幾格：可能是切換時的半格靜音
    let (from, to) = (frames.len() / 100, (frames.len() / 20).max(8));
    let pick = frames.get(from..to)?;
    let mut out = vec![0f32; BINS];
    for (_, p) in pick {
        for (o, v) in out.iter_mut().zip(p) {
            *o += v / pick.len() as f32;
        }
    }
    Some(out)
}

/// 指數積分 E1 的近似，誤差對增益的影響在 0.1 dB 以內。
fn e1(v: f32) -> f32 {
    if v < 0.1 {
        -2.31 * v.max(1e-6).log10() - 0.6
    } else if v <= 1.0 {
        -1.544 * v.log10() + 0.166
    } else {
        10f32.powf(-0.52 * v - 0.26)
    }
}
