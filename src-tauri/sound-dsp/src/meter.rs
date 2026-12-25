// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
//! 響度計（ITU-R BS.1770-4）：瞬間 0.4 秒、短期 3 秒、整體（含閘門）。
use std::f64::consts::PI;

pub const SILENCE_LUFS: f32 = -70.0;
/// 0.1 LU 一格，−70 到 +5。
const SLOTS: usize = 751;

#[derive(Clone, Copy, Default)]
struct Stage {
    b: [f64; 3],
    a: [f64; 2],
    z: [[f64; 2]; 2],
}

impl Stage {
    #[inline]
    fn run(&mut self, ch: usize, x: f64) -> f64 {
        let z = &mut self.z[ch];
        let o = self.b[0] * x + z[0];
        z[0] = self.b[1] * x - self.a[0] * o + z[1];
        z[1] = self.b[2] * x - self.a[1] * o;
        o
    }
}

pub struct Meter {
    ch: usize,
    pre: Stage,
    rlb: Stage,
    block: usize,
    filled: usize,
    acc: f64,
    /// 最近 30 個 0.1 秒的平均功率。
    recent: [f64; 30],
    at: usize,
    seen: usize,
    hist: Vec<u32>,
}

fn lufs(p: f64) -> f32 {
    if p <= 1e-10 {
        SILENCE_LUFS
    } else {
        ((-0.691 + 10.0 * p.log10()) as f32).max(SILENCE_LUFS)
    }
}

impl Meter {
    pub fn new(fs: f32, channels: usize) -> Self {
        let fs = fs as f64;
        // 規範只給 48 kHz 的係數，這裡用同一組類比原型換算到任何取樣率
        let (db, f0, q) = (3.999_843_853_973_347, 1_681.974_450_955_533, 0.707_175_236_955_419_6);
        let k = (PI * f0 / fs).tan();
        let vh = 10f64.powf(db / 20.0);
        let vb = vh.powf(0.499_666_774_154_541_6);
        let a0 = 1.0 + k / q + k * k;
        let pre = Stage {
            b: [(vh + vb * k / q + k * k) / a0, 2.0 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0],
            a: [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0],
            z: [[0.0; 2]; 2],
        };
        let (f0, q) = (38.135_470_876_024_44, 0.500_327_037_323_877_3);
        let k = (PI * f0 / fs).tan();
        let a0 = 1.0 + k / q + k * k;
        let rlb = Stage { b: [1.0, -2.0, 1.0], a: [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0], z: [[0.0; 2]; 2] };
        Meter { ch: channels.clamp(1, 2), pre, rlb, block: (fs * 0.1) as usize, filled: 0, acc: 0.0, recent: [0.0; 30], at: 0, seen: 0, hist: vec![0; SLOTS] }
    }

    pub fn push(&mut self, l: &[f32], r: &[f32]) {
        for i in 0..l.len() {
            let a = self.pre.run(0, l[i] as f64);
            let a = self.rlb.run(0, a);
            self.acc += a * a;
            if self.ch == 2 {
                let b = self.pre.run(1, r[i] as f64);
                let b = self.rlb.run(1, b);
                self.acc += b * b;
            }
            self.filled += 1;
            if self.filled == self.block {
                self.recent[self.at] = self.acc / self.block as f64;
                self.at = (self.at + 1) % 30;
                self.seen += 1;
                self.filled = 0;
                self.acc = 0.0;
                if self.seen >= 4 {
                    let m = self.momentary();
                    if m > SILENCE_LUFS {
                        let slot = (((m - SILENCE_LUFS) * 10.0) as usize).min(SLOTS - 1);
                        self.hist[slot] += 1;
                    }
                }
            }
        }
    }

    fn mean(&self, n: usize) -> f64 {
        let n = n.min(self.seen);
        if n == 0 {
            return 0.0;
        }
        (1..=n).map(|i| self.recent[(self.at + 30 - i) % 30]).sum::<f64>() / n as f64
    }

    pub fn momentary(&self) -> f32 {
        lufs(self.mean(4))
    }

    pub fn short_term(&self) -> f32 {
        lufs(self.mean(30))
    }

    pub fn integrated(&self) -> f32 {
        let power = |slot: usize| 10f64.powf((SILENCE_LUFS as f64 + (slot as f64 + 0.5) / 10.0 + 0.691) / 10.0);
        let mean = |from: usize| {
            let (mut sum, mut n) = (0.0, 0u64);
            for (i, c) in self.hist.iter().enumerate().skip(from) {
                sum += power(i) * *c as f64;
                n += *c as u64;
            }
            if n == 0 {
                0.0
            } else {
                sum / n as f64
            }
        };
        let gate = lufs(mean(0)) - 10.0;
        let from = ((gate - SILENCE_LUFS) * 10.0).max(0.0) as usize;
        lufs(mean(from.min(SLOTS)))
    }

    /// 前面的不算進整體（暖身用）；瞬間與短期接著走。
    pub fn forget(&mut self) {
        self.hist.fill(0);
    }

    /// 把另一段量到的加進來：分頭量完再合起來，整體跟一口氣量完一樣。
    pub fn add(&mut self, other: &Meter) {
        self.hist.iter_mut().zip(&other.hist).for_each(|(a, b)| *a += b);
    }
}
