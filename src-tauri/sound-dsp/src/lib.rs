// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
//! 聲音面板的運算。瀏覽器裡聽的（WASM）和輸出成檔案的（原生）是**同一份程式**，
//! 所以播放時聽到的就是成品。不要在任何一邊另外寫一套。
//!
//! * [`Chain`]：只過人聲 —— 低切 → 降噪 → 逐段音量 → 齒音 → 壓縮 → EQ。
//! * [`Master`]：人聲與配樂加在一起之後 —— 增益 → 限幅 → 響度計。
//!
//! 沒有相依套件，也不碰檔案與時間：只有「一段樣本進、一段樣本出」。
//! 參數建立時就定了；要換參數就重建一條，從前面一小段開始暖身。
mod comp;
mod curve;
mod deess;
mod denoise;
mod eq;
mod fft;
mod limiter;
mod meter;
mod params;
mod peak;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub use curve::Curve;
pub use denoise::{noise_profile, BINS};
pub use eq::response_db;
pub use meter::{Meter, SILENCE_LUFS};
pub use params::{Band, Params, BANDS, PARAM_LEN};

use comp::Compressor;
use deess::Deesser;
use denoise::Denoiser;
use eq::{Eq, HighPass};
use limiter::Limiter;
use peak::TruePeak;

const QUIET_DB: f32 = -120.0;

/// 壓縮器的讀數，畫面要用的。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Squeeze {
    /// 進壓縮器的音量（dBFS，這段時間的峰值）。
    pub in_db: f32,
    /// 壓了多少（dB，0 或負值，取這段時間壓最多的）。
    pub gr_db: f32,
}

const RESTING: Squeeze = Squeeze { in_db: QUIET_DB, gr_db: 0.0 };

pub struct Chain {
    ch: usize,
    p: Params,
    hp: HighPass,
    denoise: Denoiser,
    /// 逐段音量跟著聲音一起延遲，換音量的地方才對得準。
    level: Vec<f32>,
    at: usize,
    deess: Deesser,
    comp: Compressor,
    eq: Eq,
    read: Squeeze,
}

impl Chain {
    /// `noise` 是這份錄音安靜時的頻譜（[`noise_profile`]）；空的就邊聽邊學。
    pub fn new(sample_rate: f32, channels: usize, p: Params, noise: &[f32]) -> Self {
        let ch = channels.clamp(1, 2);
        Chain {
            ch,
            p,
            hp: HighPass::new(sample_rate, p.rumble_hz),
            denoise: Denoiser::new(ch, p.denoise_db, noise),
            level: vec![1.0; denoise::FRAME],
            at: 0,
            deess: Deesser::new(sample_rate),
            comp: Compressor::new(sample_rate, &p),
            eq: Eq::new(sample_rate, &p),
            read: RESTING,
        }
    }

    /// 出來的聲音比進去的晚幾個樣本。關掉降噪也一樣，配樂才能用固定的量對齊。
    pub const LATENCY: usize = denoise::FRAME;

    /// 讀一次、歸零一次。
    pub fn take_readout(&mut self) -> Squeeze {
        std::mem::replace(&mut self.read, RESTING)
    }

    /// 就地處理。單聲道只看 `l`，`r` 給空的。`level` 是每個樣本要乘的音量，空的 = 不動。
    pub fn process(&mut self, l: &mut [f32], r: &mut [f32], level: &[f32]) {
        for i in 0..l.len() {
            let mut x = [l[i], if self.ch == 2 { r[i] } else { 0.0 }];
            // 壞樣本（NaN / 無限大）放進濾波器會永遠出不來，整集變靜音
            for v in &mut x {
                if !v.is_finite() {
                    *v = 0.0;
                }
            }
            self.hp.run(&mut x);
            self.denoise.run(&mut x);
            let g = std::mem::replace(&mut self.level[self.at], level.get(i).copied().unwrap_or(1.0));
            self.at = (self.at + 1) % denoise::FRAME;
            x[0] *= g;
            x[1] *= g;
            self.deess.run(&mut x, self.p.deess);
            if self.p.comp {
                let (level, gr) = self.comp.run(&mut x, &self.p);
                self.read.in_db = self.read.in_db.max(level);
                self.read.gr_db = self.read.gr_db.min(gr);
            }
            self.eq.run(&mut x);
            l[i] = x[0];
            if self.ch == 2 {
                r[i] = x[1];
            }
        }
    }
}

/// 整個節目最後一關。
pub struct Master {
    ch: usize,
    gain: f32,
    ceiling: f32,
    limiter: Limiter,
    pub meter: Meter,
    out: TruePeak,
    /// 輸出的真實峰值（倍數）。
    top: f32,
    gr_db: f32,
}

impl Master {
    /// `ceiling_db` 是真實峰值的上限（dBTP）；只想量、不要壓就給很高的值。
    pub fn new(sample_rate: f32, channels: usize, gain_db: f32, ceiling_db: f32) -> Self {
        let ch = channels.clamp(1, 2);
        let db = |v: f32, lo: f32, hi: f32| 10f32.powf(if v.is_finite() { v.clamp(lo, hi) } else { 0.0 } / 20.0);
        Master {
            ch,
            gain: db(gain_db, -60.0, 60.0),
            ceiling: db(ceiling_db, -24.0, 60.0),
            limiter: Limiter::new(sample_rate),
            meter: Meter::new(sample_rate, ch),
            out: TruePeak::default(),
            top: 0.0,
            gr_db: 0.0,
        }
    }

    pub fn latency(&self) -> usize {
        self.limiter.latency()
    }

    /// 到目前為止輸出的真實峰值（dBTP）。
    pub fn true_peak_db(&self) -> f32 {
        20.0 * self.top.max(1e-6).log10()
    }

    /// 限幅器壓最多的一次（dB，0 或負值）。讀一次、歸零一次。
    pub fn take_reduction(&mut self) -> f32 {
        std::mem::replace(&mut self.gr_db, 0.0)
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for i in 0..l.len() {
            let mut x = [l[i], if self.ch == 2 { r[i] } else { 0.0 }];
            for v in &mut x {
                if !v.is_finite() {
                    *v = 0.0;
                }
            }
            let gr = self.limiter.run(&mut x, self.gain, self.ceiling);
            self.gr_db = self.gr_db.min(gr);
            self.top = self.top.max(self.out.run(x));
            l[i] = x[0];
            if self.ch == 2 {
                r[i] = x[1];
            }
        }
        self.meter.push(l, r);
    }
}

#[cfg(test)]
mod tests;
