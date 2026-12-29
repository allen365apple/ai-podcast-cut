// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
//! 壓縮器：左右聲道一起壓，軟膝 6 dB。
//!
//! 量的是瞬間音量（dB），把「該壓多少」拿去做啟動 / 釋放的平滑 ——
//! 這種做法在音量剛超過臨界值時最不會抽動（Giannoulis 等人 2012）。
use crate::params::Params;

const KNEE_DB: f32 = 6.0;

pub struct Compressor {
    attack: f32,
    release: f32,
    gr: f32,
}

/// 這個音量進來，該壓幾 dB（0 或負值）。
pub fn curve(level_db: f32, threshold_db: f32, ratio: f32) -> f32 {
    let slope = 1.0 / ratio - 1.0;
    let over = level_db - threshold_db;
    if over <= -KNEE_DB / 2.0 {
        0.0
    } else if over < KNEE_DB / 2.0 {
        slope * (over + KNEE_DB / 2.0).powi(2) / (2.0 * KNEE_DB)
    } else {
        slope * over
    }
}

impl Compressor {
    pub fn new(fs: f32, p: &Params) -> Self {
        let k = |ms: f32| (-1000.0 / (ms * fs)).exp();
        Compressor { attack: k(p.attack_ms), release: k(p.release_ms), gr: 0.0 }
    }

    /// 回（進來的音量, 壓了多少）。
    #[inline]
    pub fn run(&mut self, x: &mut [f32; 2], p: &Params) -> (f32, f32) {
        let level = 20.0 * (x[0].abs().max(x[1].abs()) + 1e-6).log10();
        let want = curve(level, p.threshold_db, p.ratio);
        let k = if want < self.gr { self.attack } else { self.release };
        self.gr = want + (self.gr - want) * k;
        if self.gr > -1e-4 {
            self.gr = 0.0;
        }
        if self.gr < 0.0 {
            let g = 10f32.powf(self.gr / 20.0);
            x[0] *= g;
            x[1] *= g;
        }
        (level, self.gr)
    }
}
