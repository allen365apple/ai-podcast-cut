// 最後更新：2026-12-29 17:28（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：音效獨立：總音量只推錄音，外加的音樂音效照自己設的大小
//! 給播放器用的進出口：人聲與配樂分開進來，出去的是最後的成品。
//! 緩衝區由這裡配置，前端直接寫進記憶體。
use crate::{response_db, Chain, Curve, Master, Params, BINS, PARAM_LEN};

/// 一次最多處理幾個樣本。
const MOST: usize = 4800;

pub struct Rack {
    ch: usize,
    chain: Chain,
    /// 總音量（倍數）：只推人聲。
    gain: f32,
    master: Master,
    curve: Curve,
    level: Vec<f32>,
    rate: f32,
    /// 配樂不處理、不跟著總音量，只延遲到跟人聲對齊。
    beds: Vec<[f32; 2]>,
    at: usize,
    out: [f32; 6],
}

unsafe fn slice<'a>(p: *const f32, n: usize) -> &'a [f32] {
    if p.is_null() {
        &[]
    } else {
        std::slice::from_raw_parts(p, n)
    }
}

/// 要一塊放 n 個 f32 的地方，用到頁面關掉為止。
#[no_mangle]
pub extern "C" fn snd_buffer(n: u32) -> *mut f32 {
    Box::leak(vec![0f32; n as usize].into_boxed_slice()).as_mut_ptr()
}

/// # Safety
/// `params` 要有 PARAM_LEN 個、`noise` 要有 BINS 個（或是空指標）。
#[no_mangle]
pub unsafe extern "C" fn snd_new(rate: f32, channels: u32, params: *const f32, noise: *const f32, gain_db: f32, ceiling_db: f32) -> *mut Rack {
    let ch = (channels as usize).clamp(1, 2);
    Box::into_raw(Box::new(Rack {
        ch,
        chain: Chain::new(rate, ch, Params::from_slice(slice(params, PARAM_LEN)), slice(noise, BINS)),
        gain: 10f32.powf(if gain_db.is_finite() { gain_db.clamp(-60.0, 60.0) } else { 0.0 } / 20.0),
        master: Master::new(rate, ch, 0.0, ceiling_db),
        curve: Curve::new(rate, []),
        level: vec![1.0; MOST],
        rate,
        beds: vec![[0.0; 2]; Chain::LATENCY],
        at: 0,
        out: [0.0; 6],
    }))
}

/// # Safety
/// `h` 是 `snd_new` 給的，之後不能再用。
#[no_mangle]
pub unsafe extern "C" fn snd_free(h: *mut Rack) {
    drop(Box::from_raw(h));
}

/// 出來的聲音比進去的晚幾個樣本。
///
/// # Safety
/// `h` 是 `snd_new` 給的。
#[no_mangle]
pub unsafe extern "C" fn snd_latency(h: *const Rack) -> u32 {
    (Chain::LATENCY + (*h).master.latency()) as u32
}

/// 逐段音量：`n` 組（成品的第幾毫秒, dB）。
///
/// # Safety
/// `h` 是 `snd_new` 給的，`pts` 有 2n 個數字。
#[no_mangle]
pub unsafe extern "C" fn snd_level(h: *mut Rack, pts: *const f64, n: u32) {
    let v = std::slice::from_raw_parts(pts, n as usize * 2);
    (*h).curve = Curve::new((*h).rate, v.chunks_exact(2).map(|p| (p[0], p[1])));
}

/// 成品從第 `from` 個樣本開始的 n 個（最多 MOST）：人聲在 `l`、`r`，就地換成處理好的；配樂 `bl`、`br` 沒有就給空指標。
///
/// # Safety
/// `h` 是 `snd_new` 給的，每一塊都要有 n 個樣本。
#[no_mangle]
pub unsafe extern "C" fn snd_process(h: *mut Rack, from: f64, l: *mut f32, r: *mut f32, bl: *const f32, br: *const f32, n: u32) {
    let (s, n) = (&mut *h, (n as usize).min(MOST));
    let (l, r) = (std::slice::from_raw_parts_mut(l, n), std::slice::from_raw_parts_mut(r, n));
    let (bl, br) = (slice(bl, n), slice(br, n));
    // 單聲道的節目：先合成一軌再處理，響度才會跟輸出的檔案一樣
    let mono = s.ch == 1;
    if mono {
        l.iter_mut().zip(r.iter()).for_each(|(a, b)| *a = (*a + *b) / 2.0);
    }
    s.curve.fill(from, &mut s.level[..n]);
    s.chain.process(l, if mono { &mut [] } else { r }, &s.level[..n]);
    for i in 0..n {
        let b = match (bl.get(i), br.get(i)) {
            (Some(a), Some(b)) if mono => [(a + b) / 2.0, 0.0],
            (Some(a), Some(b)) => [*a, *b],
            _ => [0.0; 2],
        };
        let b = std::mem::replace(&mut s.beds[s.at], b);
        s.at = (s.at + 1) % Chain::LATENCY;
        l[i] = l[i] * s.gain + b[0];
        if !mono {
            r[i] = r[i] * s.gain + b[1];
        }
    }
    s.master.process(l, if mono { &mut [] } else { r });
    if mono {
        r.copy_from_slice(l);
    }
}

/// 讀數：瞬間、短期（LUFS）、進壓縮器的音量、壓縮器壓了多少、限幅器壓了多少、真實峰值。
///
/// # Safety
/// `h` 是 `snd_new` 給的。
#[no_mangle]
pub unsafe extern "C" fn snd_read(h: *mut Rack) -> *const f32 {
    let s = &mut *h;
    let c = s.chain.take_readout();
    s.out = [s.master.meter.momentary(), s.master.meter.short_term(), c.in_db, c.gr_db, s.master.take_reduction(), s.master.true_peak_db()];
    s.out.as_ptr()
}

/// 這組設定在某個頻率加減幾 dB（畫 EQ 曲線）。
///
/// # Safety
/// `params` 要有 PARAM_LEN 個。
#[no_mangle]
pub unsafe extern "C" fn snd_response(params: *const f32, rate: f32, hz: f32) -> f32 {
    response_db(&Params::from_slice(slice(params, PARAM_LEN)), rate, hz)
}

/// 這個音量進壓縮器會被壓幾 dB（畫壓縮曲線）。
#[no_mangle]
pub extern "C" fn snd_squeeze(level_db: f32, threshold_db: f32, ratio: f32) -> f32 {
    crate::comp::curve(level_db, threshold_db, ratio)
}
