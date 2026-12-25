// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
//! 固定長度的複數 FFT（基 2）。左右聲道塞在實部與虛部，一次算兩軌。
use std::f32::consts::PI;

pub struct Fft {
    n: usize,
    cos: Vec<f32>,
    sin: Vec<f32>,
    rev: Vec<u32>,
}

impl Fft {
    pub fn new(n: usize) -> Self {
        assert!(n.is_power_of_two());
        let bits = n.trailing_zeros();
        Fft {
            n,
            cos: (0..n / 2).map(|i| (2.0 * PI * i as f32 / n as f32).cos()).collect(),
            sin: (0..n / 2).map(|i| -(2.0 * PI * i as f32 / n as f32).sin()).collect(),
            rev: (0..n as u32).map(|i| i.reverse_bits() >> (32 - bits)).collect(),
        }
    }

    pub fn forward(&self, re: &mut [f32], im: &mut [f32]) {
        let n = self.n;
        let (re, im) = (&mut re[..n], &mut im[..n]);
        for i in 0..n {
            let j = self.rev[i] as usize;
            if i < j {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        let mut half = 1;
        while half < n {
            let step = n / (2 * half);
            for base in (0..n).step_by(2 * half) {
                let (ra, rb) = re[base..base + 2 * half].split_at_mut(half);
                let (ia, ib) = im[base..base + 2 * half].split_at_mut(half);
                for k in 0..half {
                    let (c, s) = (self.cos[k * step], self.sin[k * step]);
                    let tr = rb[k] * c - ib[k] * s;
                    let ti = rb[k] * s + ib[k] * c;
                    rb[k] = ra[k] - tr;
                    ib[k] = ia[k] - ti;
                    ra[k] += tr;
                    ia[k] += ti;
                }
            }
            half *= 2;
        }
    }

    /// 反轉換（含 1/n）：實部虛部對調，跑一次正轉換就是反轉換。
    pub fn inverse(&self, re: &mut [f32], im: &mut [f32]) {
        self.forward(im, re);
        let k = 1.0 / self.n as f32;
        for v in re[..self.n].iter_mut().chain(im[..self.n].iter_mut()) {
            *v *= k;
        }
    }
}
