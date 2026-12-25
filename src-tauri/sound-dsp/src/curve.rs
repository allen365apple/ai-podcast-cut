// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
//! 逐段音量：控制點之間在 dB 上拉直線，頭尾維持最前與最後的值。

pub struct Curve {
    /// （第幾個樣本, dB），依時間排。
    pts: Vec<(f64, f64)>,
    at: usize,
}

fn lin(db: f64) -> f32 {
    10f64.powf(db / 20.0) as f32
}

impl Curve {
    /// `pts` 是（毫秒, dB）。
    pub fn new(sample_rate: f32, pts: impl IntoIterator<Item = (f64, f64)>) -> Self {
        let k = sample_rate as f64 / 1000.0;
        let mut pts: Vec<_> = pts.into_iter().filter(|(a, b)| a.is_finite() && b.is_finite()).map(|(ms, db)| (ms * k, db.clamp(-60.0, 60.0))).collect();
        pts.sort_by(|a, b| a.0.total_cmp(&b.0));
        Curve { pts, at: 0 }
    }

    /// 從第 `from` 個樣本開始，每個樣本要乘多少。
    pub fn fill(&mut self, from: f64, out: &mut [f32]) {
        if self.pts.is_empty() {
            return out.fill(1.0);
        }
        // at = 後面還沒到的第一個點。跳回前面聽的時候重找
        if self.at > 0 && self.pts[self.at - 1].0 > from {
            self.at = 0;
        }
        let mut i = 0;
        while i < out.len() {
            let t = from + i as f64;
            while self.at < self.pts.len() && self.pts[self.at].0 <= t {
                self.at += 1;
            }
            // 到下一個點之前都是同一條線
            let end = self.pts.get(self.at).map_or(out.len(), |p| ((p.0 - from).ceil() as usize).clamp(i + 1, out.len()));
            let seg = &mut out[i..end];
            match (self.at.checked_sub(1).map(|k| self.pts[k]), self.pts.get(self.at)) {
                (Some(a), Some(b)) if a.1 != b.1 => {
                    let slope = (b.1 - a.1) / (b.0 - a.0);
                    seg.iter_mut().enumerate().for_each(|(k, v)| *v = lin(a.1 + slope * (t + k as f64 - a.0)));
                }
                (Some(a), _) => seg.fill(lin(a.1)),
                (None, Some(b)) => seg.fill(lin(b.1)),
                (None, None) => {}
            }
            i = end;
        }
    }
}
