// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
//! 真實峰值：數位樣本之間的波形會再高一點，轉檔時就會破音。這裡把中間三個點算出來一起看。
use std::f32::consts::PI;

/// 往前後各看幾個樣本。
const SIDE: usize = 6;
const TAPS: usize = SIDE * 2;
/// 算出來的峰值屬於幾個樣本之前。
pub const DELAY: usize = SIDE;

pub struct TruePeak {
    /// 1/4、2/4、3/4 三個位置的內插係數。
    h: [[f32; TAPS]; 3],
    /// 寫兩份，讀的時候就不用繞回開頭。
    z: [[f32; TAPS * 2]; 2],
    at: usize,
}

impl Default for TruePeak {
    fn default() -> Self {
        let mut h = [[0.0; TAPS]; 3];
        for (k, row) in h.iter_mut().enumerate() {
            let frac = (k + 1) as f32 / 4.0;
            for (i, v) in row.iter_mut().enumerate() {
                // 第 SIDE-1 個樣本之後 frac 的位置
                let t = i as f32 - (SIDE as f32 - 1.0) - frac;
                let w = (PI * t / (2.0 * SIDE as f32)).cos();
                *v = (PI * t).sin() / (PI * t) * w * w;
            }
            let sum: f32 = row.iter().sum();
            row.iter_mut().for_each(|v| *v /= sum);
        }
        TruePeak { h, z: [[0.0; TAPS * 2]; 2], at: 0 }
    }
}

impl TruePeak {
    /// 放進一個樣本，回 `DELAY` 個樣本之前那一帶的峰值。
    #[inline]
    pub fn run(&mut self, x: [f32; 2]) -> f32 {
        let mut top = 0f32;
        for (z, v) in self.z.iter_mut().zip(x) {
            z[self.at] = v;
            z[self.at + TAPS] = v;
            let w: &[f32; TAPS] = z[self.at + 1..self.at + 1 + TAPS].try_into().expect("固定長度");
            top = top.max(w[SIDE - 1].abs());
            for h in &self.h {
                let mut s = 0.0;
                for (a, b) in h.iter().zip(w) {
                    s += a * b;
                }
                top = top.max(s.abs());
            }
        }
        self.at = (self.at + 1) % TAPS;
        top
    }
}
