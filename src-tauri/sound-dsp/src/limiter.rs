// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
//! 限幅器：先往後看 5 ms，在尖峰到之前就把音量收好，所以不會破音也沒有喀聲。

use crate::peak::{TruePeak, DELAY};

pub struct Limiter {
    n: usize,
    peak: TruePeak,
    /// 比視窗多 DELAY 格：峰值要晚幾個樣本才算得出來。
    delay: Vec<[f32; 2]>,
    out: usize,
    /// 每個樣本需要的倍數（1 = 不用壓）。
    need: Vec<f32>,
    /// 目前視窗內最小值的候選（單調佇列，存絕對位置）。
    queue: Vec<u64>,
    head: usize,
    len: usize,
    t: u64,
    held: f32,
    boxed: Vec<f32>,
    sum: f64,
    release: f32,
}

impl Limiter {
    pub fn new(fs: f32) -> Self {
        let n = ((fs * 0.005) as usize).max(16);
        Limiter {
            n,
            peak: TruePeak::default(),
            delay: vec![[0.0; 2]; n + DELAY],
            out: 0,
            need: vec![1.0; n],
            queue: vec![0; n + 1],
            head: 0,
            len: 0,
            t: 0,
            held: 1.0,
            boxed: vec![1.0; n],
            sum: n as f64,
            release: 1.0 - (-1.0 / (0.08 * fs)).exp(),
        }
    }

    pub fn latency(&self) -> usize {
        self.delay.len()
    }

    /// 回壓了幾 dB（0 或負值）。
    #[inline]
    pub fn run(&mut self, x: &mut [f32; 2], gain: f32, ceiling: f32) -> f32 {
        let n = self.n;
        let at = (self.t % n as u64) as usize;
        let y = [x[0] * gain, x[1] * gain];
        let peak = self.peak.run(y);
        let need = if peak > ceiling { ceiling / peak } else { 1.0 };

        // 視窗最小值：n 個樣本之內最需要壓的那一個
        while self.len > 0 {
            let front = self.queue[self.head];
            if front + (n as u64) <= self.t {
                self.head = (self.head + 1) % self.queue.len();
                self.len -= 1;
            } else {
                break;
            }
        }
        while self.len > 0 {
            let last = self.queue[(self.head + self.len - 1) % self.queue.len()];
            if self.need[(last % n as u64) as usize] >= need {
                self.len -= 1;
            } else {
                break;
            }
        }
        self.need[at] = need;
        let tail = (self.head + self.len) % self.queue.len();
        self.queue[tail] = self.t;
        self.len += 1;
        let min = self.need[(self.queue[self.head] % n as u64) as usize];

        // 壓下去要立刻，放開慢慢來；再取平均，音量就是斜的不是階梯
        self.held = if min < self.held { min } else { self.held + (min - self.held) * self.release };
        self.sum += (self.held - self.boxed[at]) as f64;
        self.boxed[at] = self.held;
        // 加加減減久了會有誤差，走完一圈就重算一次
        if at == n - 1 {
            self.sum = self.boxed.iter().map(|v| *v as f64).sum();
        }
        let g = ((self.sum / n as f64) as f32).min(1.0);

        let out = std::mem::replace(&mut self.delay[self.out], y);
        self.out = (self.out + 1) % self.delay.len();
        self.t += 1;
        x[0] = out[0] * g;
        x[1] = out[1] * g;
        if g >= 0.9999 {
            0.0
        } else {
            20.0 * g.log10()
        }
    }
}
