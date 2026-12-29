// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
//! 齒音：ㄙ、ㄕ、ㄘ 的時候才把 5.5 kHz 以上壓下去，其他時候不動。
//!
//! 判斷靠「高頻佔整體多少」，不是高頻有多大聲 —— 大聲講話時高頻也大，但比例不變。
use std::f64::consts::PI;

const SPLIT_HZ: f64 = 5500.0;
/// 高頻比整體低不到這麼多 dB，就當作齒音。
const RATIO_DB: f32 = -9.0;
/// 比這小聲的不處理（安靜的嘶聲是降噪的事）。
const FLOOR_DB: f32 = -48.0;
const MAX_CUT_DB: f32 = 12.0;

pub struct Deesser {
    c: [f64; 5],
    z: [[f64; 2]; 2],
    high: f32,
    full: f32,
    cut: f32,
    fast: f32,
    attack: f32,
    release: f32,
}

impl Deesser {
    pub fn new(fs: f32) -> Self {
        let w = 2.0 * PI * SPLIT_HZ / fs as f64;
        let (sin, cos) = w.sin_cos();
        let alpha = sin * std::f64::consts::FRAC_1_SQRT_2;
        let a0 = 1.0 + alpha;
        let coef = |ms: f32| 1.0 - (-1000.0 / (ms * fs)).exp();
        Deesser {
            c: [(1.0 + cos) / 2.0 / a0, -(1.0 + cos) / a0, (1.0 + cos) / 2.0 / a0, -2.0 * cos / a0, (1.0 - alpha) / a0],
            z: [[0.0; 2]; 2],
            high: 0.0,
            full: 0.0,
            cut: 0.0,
            fast: coef(4.0),
            attack: coef(1.5),
            release: coef(40.0),
        }
    }

    #[inline]
    pub fn run(&mut self, x: &mut [f32; 2], amount: f32) {
        if amount <= 0.0 {
            return;
        }
        let mut h = [0f32; 2];
        for i in 0..2 {
            let v = x[i] as f64;
            let z = &mut self.z[i];
            let o = self.c[0] * v + z[0];
            z[0] = self.c[1] * v - self.c[3] * o + z[1];
            z[1] = self.c[2] * v - self.c[4] * o;
            h[i] = o as f32;
        }
        self.high += (h[0] * h[0] + h[1] * h[1] - self.high) * self.fast;
        self.full += (x[0] * x[0] + x[1] * x[1] - self.full) * self.fast;
        let high_db = 10.0 * (self.high + 1e-12).log10();
        let ratio = high_db - 10.0 * (self.full + 1e-12).log10();
        let want = if high_db > FLOOR_DB && ratio > RATIO_DB { ((ratio - RATIO_DB) * 2.0).min(MAX_CUT_DB) * amount } else { 0.0 };
        self.cut += (want - self.cut) * if want > self.cut { self.attack } else { self.release };
        if self.cut > 0.01 {
            let g = 10f32.powf(-self.cut / 20.0) - 1.0;
            x[0] += h[0] * g;
            x[1] += h[1] * g;
        }
    }
}
