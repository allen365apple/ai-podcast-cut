// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
//! 低切與四段 EQ。係數照 RBJ Audio EQ Cookbook。
use crate::params::{Params, BANDS};
use std::f64::consts::PI;

#[derive(Debug, Clone, Copy, Default)]
struct Coef {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
}

#[derive(Debug, Clone, Copy)]
enum Shape {
    HighPass,
    LowShelf,
    Peak,
    HighShelf,
}

const SHAPES: [Shape; BANDS] = [Shape::LowShelf, Shape::Peak, Shape::Peak, Shape::HighShelf];

fn coef(shape: Shape, fs: f64, hz: f64, db: f64, q: f64) -> Coef {
    let w = 2.0 * PI * hz.min(fs * 0.49) / fs;
    let (sin, cos) = w.sin_cos();
    let alpha = sin / (2.0 * q);
    let a = 10f64.powf(db / 40.0);
    let s = 2.0 * a.sqrt() * alpha;
    let (b0, b1, b2, a0, a1, a2) = match shape {
        Shape::HighPass => ((1.0 + cos) / 2.0, -(1.0 + cos), (1.0 + cos) / 2.0, 1.0 + alpha, -2.0 * cos, 1.0 - alpha),
        Shape::Peak => (1.0 + alpha * a, -2.0 * cos, 1.0 - alpha * a, 1.0 + alpha / a, -2.0 * cos, 1.0 - alpha / a),
        Shape::LowShelf => (
            a * ((a + 1.0) - (a - 1.0) * cos + s),
            2.0 * a * ((a - 1.0) - (a + 1.0) * cos),
            a * ((a + 1.0) - (a - 1.0) * cos - s),
            (a + 1.0) + (a - 1.0) * cos + s,
            -2.0 * ((a - 1.0) + (a + 1.0) * cos),
            (a + 1.0) + (a - 1.0) * cos - s,
        ),
        Shape::HighShelf => (
            a * ((a + 1.0) + (a - 1.0) * cos + s),
            -2.0 * a * ((a - 1.0) + (a + 1.0) * cos),
            a * ((a + 1.0) + (a - 1.0) * cos - s),
            (a + 1.0) - (a - 1.0) * cos + s,
            2.0 * ((a - 1.0) - (a + 1.0) * cos),
            (a + 1.0) - (a - 1.0) * cos - s,
        ),
    };
    Coef { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 }
}

/// 某個頻率被這組設定加減了幾 dB（畫曲線與測試用）。
pub fn response_db(p: &Params, fs: f32, hz: f32) -> f32 {
    let w = 2.0 * PI * hz as f64 / fs as f64;
    let mag = |c: Coef| {
        let (s1, c1) = w.sin_cos();
        let (s2, c2) = (2.0 * w).sin_cos();
        let num = (c.b0 + c.b1 * c1 + c.b2 * c2).powi(2) + (c.b1 * s1 + c.b2 * s2).powi(2);
        let den = (1.0 + c.a1 * c1 + c.a2 * c2).powi(2) + (c.a1 * s1 + c.a2 * s2).powi(2);
        10.0 * (num / den).max(1e-20).log10()
    };
    let mut out = 0.0;
    if p.rumble_hz > 0.0 {
        out += mag(coef(Shape::HighPass, fs as f64, p.rumble_hz as f64, 0.0, std::f64::consts::FRAC_1_SQRT_2));
    }
    for (shape, b) in SHAPES.iter().zip(&p.bands) {
        out += mag(coef(*shape, fs as f64, b.hz as f64, b.db as f64, b.q as f64));
    }
    out as f32
}

#[derive(Debug, Clone, Copy, Default)]
struct Biquad {
    c: Coef,
    z: [[f64; 2]; 2],
}

impl Biquad {
    #[inline]
    fn run(&mut self, x: &mut [f32; 2]) {
        for (v, z) in x.iter_mut().zip(&mut self.z) {
            let i = *v as f64;
            let o = self.c.b0 * i + z[0];
            z[0] = self.c.b1 * i - self.c.a1 * o + z[1];
            z[1] = self.c.b2 * i - self.c.a2 * o;
            // 尾巴衰到非正規數時每一步都要慢上百倍，直接歸零
            if z[0].abs() < 1e-25 {
                z[0] = 0.0;
            }
            if z[1].abs() < 1e-25 {
                z[1] = 0.0;
            }
            *v = o as f32;
        }
    }
}

pub struct HighPass(Option<Biquad>);

impl HighPass {
    pub fn new(fs: f32, hz: f32) -> Self {
        HighPass((hz > 0.0).then(|| Biquad { c: coef(Shape::HighPass, fs as f64, hz as f64, 0.0, std::f64::consts::FRAC_1_SQRT_2), ..Default::default() }))
    }
    #[inline]
    pub fn run(&mut self, x: &mut [f32; 2]) {
        if let Some(f) = &mut self.0 {
            f.run(x);
        }
    }
}

/// 沒有加減的頻段不用算。
pub struct Eq(Vec<Biquad>);

impl Eq {
    pub fn new(fs: f32, p: &Params) -> Self {
        Eq(SHAPES
            .iter()
            .zip(&p.bands)
            .filter(|(_, b)| b.db != 0.0)
            .map(|(s, b)| Biquad { c: coef(*s, fs as f64, b.hz as f64, b.db as f64, b.q as f64), ..Default::default() })
            .collect())
    }
    #[inline]
    pub fn run(&mut self, x: &mut [f32; 2]) {
        for f in &mut self.0 {
            f.run(x);
        }
    }
}
