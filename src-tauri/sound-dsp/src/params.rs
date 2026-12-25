// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
//! 參數只有一種傳法：一串數字。瀏覽器和輸出都從 `Params::from_slice` 進來，
//! 對應表在前端的 `src/sound/spec.ts`（`packSound`），改了這裡就要一起改。

pub const BANDS: usize = 4;
pub const PARAM_LEN: usize = 9 + BANDS * 3;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Band {
    pub hz: f32,
    pub db: f32,
    pub q: f32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Params {
    /// 這以下的低頻切掉（Hz）。0 = 不做。
    pub rumble_hz: f32,
    /// 降噪量（dB）。0 = 不做。
    pub denoise_db: f32,
    /// 齒音 0–1。0 = 不做。
    pub deess: f32,
    pub comp: bool,
    pub threshold_db: f32,
    pub ratio: f32,
    pub attack_ms: f32,
    pub release_ms: f32,
    /// 低架、兩個鐘形、高架。
    pub bands: [Band; BANDS],
}

fn within(v: f32, lo: f32, hi: f32, fallback: f32) -> f32 {
    if v.is_finite() {
        v.clamp(lo, hi)
    } else {
        fallback
    }
}

impl Params {
    /// 不夠長的補 0，離譜的夾回範圍 —— 這一關過了，後面就不用再檢查。
    pub fn from_slice(v: &[f32]) -> Self {
        let at = |i: usize| v.get(i).copied().unwrap_or(0.0);
        let off_or = |i: usize, lo: f32, hi: f32| if at(i) > 0.0 { within(at(i), lo, hi, 0.0) } else { 0.0 };
        let eq_on = at(8) > 0.5;
        let mut bands = [Band { hz: 1000.0, db: 0.0, q: 1.0 }; BANDS];
        for (i, b) in bands.iter_mut().enumerate() {
            let o = 9 + i * 3;
            b.hz = within(at(o), 20.0, 20000.0, 1000.0);
            b.db = if eq_on { within(at(o + 1), -18.0, 18.0, 0.0) } else { 0.0 };
            b.q = within(at(o + 2), 0.2, 8.0, 1.0);
        }
        Params {
            rumble_hz: off_or(0, 20.0, 200.0),
            denoise_db: off_or(1, 1.0, 30.0),
            deess: off_or(2, 0.0, 1.0),
            comp: at(3) > 0.5,
            threshold_db: within(at(4), -60.0, 0.0, -18.0),
            ratio: within(at(5), 1.0, 20.0, 1.0),
            attack_ms: within(at(6), 0.1, 200.0, 10.0),
            release_ms: within(at(7), 10.0, 3000.0, 300.0),
            bands,
        }
    }
}
