// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
use super::*;
use crate::fft::Fft;
use std::f32::consts::PI;

const FS: f32 = 48_000.0;

/// 每次都一樣的亂數，測試才不會時好時壞。
struct Rand(u64);
impl Rand {
    fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 40) as f32 / (1u64 << 23) as f32 - 1.0
    }
}

fn sine(hz: f32, amp: f32, n: usize) -> Vec<f32> {
    (0..n).map(|i| amp * (2.0 * PI * hz * i as f32 / FS).sin()).collect()
}

fn rms_db(x: &[f32]) -> f32 {
    10.0 * (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32 + 1e-12).log10()
}

/// 全部關掉的一組設定，只改要測的。
fn off() -> [f32; PARAM_LEN] {
    let mut v = [0.0; PARAM_LEN];
    v[4] = -18.0;
    v[5] = 4.0;
    v[6] = 10.0;
    v[7] = 300.0;
    for (i, hz) in [120.0, 400.0, 3000.0, 9000.0].iter().enumerate() {
        v[9 + i * 3] = *hz;
        v[11 + i * 3] = 1.0;
    }
    v
}

fn run_with(v: &[f32], input: &[f32], noise: &[f32], level: &[f32]) -> Vec<f32> {
    let mut c = Chain::new(FS, 1, Params::from_slice(v), noise);
    let mut x = input.to_vec();
    x.extend(std::iter::repeat(0.0).take(Chain::LATENCY));
    for (i, b) in x.chunks_mut(128).enumerate() {
        c.process(b, &mut [], level.get(i * 128..).unwrap_or(&[]));
    }
    x.split_off(Chain::LATENCY)
}

fn run(v: &[f32], input: &[f32]) -> Vec<f32> {
    run_with(v, input, &[], &[])
}

fn master(input: &[f32], gain_db: f32, ceiling_db: f32) -> (Vec<f32>, Master) {
    let mut m = Master::new(FS, 1, gain_db, ceiling_db);
    let mut x = input.to_vec();
    x.extend(std::iter::repeat(0.0).take(m.latency()));
    for b in x.chunks_mut(480) {
        m.process(b, &mut []);
    }
    let out = x.split_off(m.latency());
    (out, m)
}

/// 半秒說話、半秒只剩底噪，輪流。回（人聲, 人聲加底噪）。
fn talk(seconds: usize) -> (Vec<f32>, Vec<f32>) {
    let mut r = Rand(11);
    let voice: Vec<f32> = (0..48_000 * seconds)
        .map(|i| if (i / 24_000) % 2 == 1 { (1..12).map(|h| 0.08 / h as f32 * (2.0 * PI * 160.0 * h as f32 * i as f32 / FS).sin()).sum::<f32>() } else { 0.0 })
        .collect();
    let mixed = voice.iter().map(|v| v + r.next() * 0.006).collect();
    (voice, mixed)
}

#[test]
fn fft_round_trip() {
    let f = Fft::new(1024);
    let mut r = Rand(7);
    let (a, b): (Vec<f32>, Vec<f32>) = (0..1024).map(|_| (r.next(), r.next())).unzip();
    let (mut re, mut im) = (a.clone(), b.clone());
    f.forward(&mut re, &mut im);
    f.inverse(&mut re, &mut im);
    for i in 0..1024 {
        assert!((re[i] - a[i]).abs() < 1e-5 && (im[i] - b[i]).abs() < 1e-5);
    }
}

#[test]
fn all_off_is_the_same_sound() {
    let mut r = Rand(3);
    let x: Vec<f32> = (0..48_000).map(|_| r.next() * 0.5).collect();
    let y = run(&off(), &x);
    for (a, b) in x.iter().zip(&y) {
        assert!((a - b).abs() < 1e-6, "{a} {b}");
    }
}

#[test]
fn denoise_quiets_the_room_and_keeps_the_voice() {
    let (voice, mixed) = talk(8);
    let n = mixed.len();
    let mut v = off();
    v[1] = 12.0;
    let noise = noise_profile([(&mixed[..], &[][..])]).unwrap();
    // 避開交界 0.1 秒
    let pick = |x: &[f32], t: bool, from: usize| -> Vec<f32> { (from..n).filter(|i| ((i / 24_000) % 2 == 1) == t && (4_800..19_200).contains(&(i % 24_000))).map(|i| x[i]).collect() };
    // 量過底噪的從頭就準；沒量過的聽一下才會
    for (noise, from) in [(&noise[..], 0), (&[][..], n / 2)] {
        let y = run_with(&v, &mixed, noise, &[]);
        let cut = rms_db(&pick(&mixed, false, from)) - rms_db(&pick(&y, false, from));
        let kept = rms_db(&pick(&y, true, from)) - rms_db(&pick(&voice, true, from));
        assert!((10.0..13.0).contains(&cut), "底噪少了 {cut} dB");
        assert!(kept.abs() < 0.5, "人聲變了 {kept} dB");
    }
}

#[test]
fn starting_in_the_middle_sounds_like_the_whole_run() {
    // 跳到說話中間播，和從頭播到那裡，聲音要一樣（播放器會先暖身 1.5 秒）
    let (_, mixed) = talk(12);
    let noise = noise_profile([(&mixed[..], &[][..])]).unwrap();
    let mut v = off();
    (v[0], v[1], v[2], v[3], v[4], v[8], v[16]) = (80.0, 12.0, 0.3, 1.0, -24.0, 1.0, 3.0);
    let whole = run_with(&v, &mixed, &noise, &[]);
    for at in [48_000 * 4 + 30_000, 48_000 * 7 + 1_000] {
        let from = at - 72_000;
        let part = run_with(&v, &mixed[from..], &noise, &[]);
        let (a, b) = (&whole[at..at + 96_000], &part[72_000..72_000 + 96_000]);
        let diff: Vec<f32> = a.iter().zip(b).map(|(x, y)| x - y).collect();
        let gap = rms_db(&diff) - rms_db(a);
        assert!(gap < -40.0, "差了 {gap} dB");
    }
}

#[test]
fn silence_does_not_teach_the_denoiser() {
    // 前面是剪出來的空白：接下來的底噪一樣要壓得掉
    let (_, mixed) = talk(4);
    let noise = noise_profile([(&mixed[..], &[][..])]).unwrap();
    let mut x = vec![0.0; 48_000 * 5];
    x.extend(&mixed);
    let mut v = off();
    v[1] = 12.0;
    let y = run_with(&v, &x, &noise, &[]);
    let quiet = 48_000 * 5 + 4_800..48_000 * 5 + 19_200;
    let cut = rms_db(&x[quiet.clone()]) - rms_db(&y[quiet]);
    assert!(cut > 10.0, "{cut}");
}

#[test]
fn level_changes_land_on_the_sound_they_belong_to() {
    let x = sine(500.0, 0.1, 48_000);
    let level: Vec<f32> = (0..48_000).map(|i| if i < 24_000 { 1.0 } else { 2.0 }).collect();
    let y = run_with(&off(), &x, &[], &level);
    assert!((0..48_000).all(|i| (y[i] - x[i] * level[i]).abs() < 1e-6));
}

#[test]
fn compressor_follows_the_ratio() {
    assert_eq!(comp::curve(-40.0, -18.0, 4.0), 0.0);
    assert!((comp::curve(-6.0, -18.0, 4.0) + 9.0).abs() < 1e-4);
    // 4:1：大小聲原本差 20 dB，壓完剩不到 10 dB
    let mut v = off();
    v[3] = 1.0;
    v[4] = -30.0;
    let (loud, soft) = (run(&v, &sine(300.0, 0.5, 96_000)), run(&v, &sine(300.0, 0.05, 96_000)));
    let gap = rms_db(&loud[48_000..]) - rms_db(&soft[48_000..]);
    assert!((5.0..10.0).contains(&gap), "{gap}");
}

#[test]
fn eq_sounds_like_the_curve_it_draws() {
    let mut v = off();
    v[0] = 80.0;
    v[8] = 1.0;
    v[10] = -4.0;
    v[13] = -3.0;
    v[16] = 5.0;
    v[19] = 3.0;
    let p = Params::from_slice(&v);
    for hz in [50.0, 120.0, 400.0, 1000.0, 3000.0, 12_000.0] {
        let x = sine(hz, 0.1, 48_000);
        let y = run(&v, &x);
        let got = rms_db(&y[24_000..]) - rms_db(&x[24_000..]);
        let want = response_db(&p, FS, hz);
        assert!((got - want).abs() < 0.1, "{hz} Hz：{got} / {want}");
    }
}

#[test]
fn never_louder_than_the_ceiling() {
    // 樣本之間的峰值也算：11 kHz、45 度的正弦，樣本只看得到 -3 dB
    let fourth: Vec<f32> = (0..48_000).map(|i| 0.9 * (PI / 2.0 * i as f32 + PI / 4.0).sin()).collect();
    let mut r = Rand(5);
    let bursts: Vec<f32> = (0..96_000).map(|i| r.next() * if (i / 3_000) % 5 == 0 { 0.9 } else { 0.1 }).collect();
    for x in [fourth, bursts] {
        let (y, m) = master(&x, 18.0, -2.0);
        let top = 20.0 * y.iter().fold(0f32, |a, b| a.max(b.abs())).log10();
        assert!(top <= -1.99, "樣本 {top}");
        assert!(m.true_peak_db() <= -1.9, "真實峰值 {}", m.true_peak_db());
    }
}

#[test]
fn quiet_programme_only_gets_the_gain() {
    let x = sine(440.0, 0.05, 24_000);
    let (y, m) = master(&x, 6.0, -1.0);
    let g = 10f32.powf(6.0 / 20.0);
    assert!(x.iter().zip(&y).all(|(a, b)| (a * g - b).abs() < 1e-5));
    assert!((m.true_peak_db() - 20.0 * (0.05 * g).log10()).abs() < 0.05);
}

#[test]
fn meter_matches_the_standard() {
    // EBU Tech 3341：1 kHz 立體聲 -23 dBFS → -23 LUFS；單聲道少 3 dB
    let x = sine(1000.0, 10f32.powf(-23.0 / 20.0), 48_000 * 20);
    let mut m = Meter::new(FS, 2);
    m.push(&x, &x);
    for v in [m.momentary(), m.short_term(), m.integrated()] {
        assert!((v + 23.0).abs() < 0.1, "{v}");
    }
    let mut m = Meter::new(FS, 1);
    m.push(&x, &[]);
    assert!((m.integrated() + 26.0).abs() < 0.1);
    // 後面接很久的安靜：閘門要擋掉
    m.push(&vec![0.0; 48_000 * 30], &[]);
    assert!((m.integrated() + 26.0).abs() < 0.2, "{}", m.integrated());
}

#[test]
fn a_broken_sample_does_not_silence_the_rest() {
    let mut v = off();
    v[0] = 80.0;
    v[1] = 12.0;
    v[2] = 0.5;
    v[3] = 1.0;
    let mut x = sine(300.0, 0.2, 48_000);
    x[1000] = f32::NAN;
    x[2000] = f32::INFINITY;
    let y = run(&v, &x);
    assert!(y.iter().all(|v| v.is_finite()));
    assert!(rms_db(&y[24_000..]) > -40.0);
}

#[test]
fn stereo_keeps_its_sides() {
    let mut v = off();
    v[3] = 1.0;
    v[1] = 12.0;
    let mut c = Chain::new(FS, 2, Params::from_slice(&v), &[]);
    let (mut l, mut r) = (sine(300.0, 0.4, 48_000), sine(300.0, 0.2, 48_000));
    for (a, b) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
        c.process(a, b, &[]);
    }
    let gap = rms_db(&l[24_000..]) - rms_db(&r[24_000..]);
    assert!((gap - 6.02).abs() < 0.1, "{gap}");
}

#[test]
fn curve_is_the_same_wherever_it_starts() {
    let pts = [(10.0, 0.0), (20.0, -6.0), (20.0, 3.0), (40.0, 3.0), (41.0, 9.0)];
    let mut whole = vec![0f32; 2400];
    Curve::new(FS, pts).fill(0.0, &mut whole);
    let db = |v: f32| 20.0 * v.log10();
    assert!((db(whole[0])).abs() < 1e-4 && (db(whole[720]) + 3.0).abs() < 1e-3);
    assert!((db(whole[960]) - 3.0).abs() < 1e-4 && (db(whole[2399]) - 9.0).abs() < 1e-4);
    let mut c = Curve::new(FS, pts);
    // 亂跳著讀也要一樣
    for from in [1900usize, 0, 500, 940, 959, 960, 961, 2399] {
        let mut part = vec![0f32; (2400 - from).min(77)];
        c.fill(from as f64, &mut part);
        assert!(part.iter().zip(&whole[from..]).all(|(a, b)| (a - b).abs() < 1e-6), "from {from}");
    }
    Curve::new(FS, []).fill(5.0, &mut whole);
    assert!(whole.iter().all(|v| *v == 1.0));
}

#[test]
fn meters_add_up() {
    let x: Vec<f32> = (0..FS as usize * 12).map(|i| (i as f32 * 0.05).sin() * if i / 48_000 % 3 == 0 { 0.02 } else { 0.3 }).collect();
    let mut whole = Meter::new(FS, 1);
    whole.push(&x, &[]);
    let mut sum = Meter::new(FS, 1);
    for from in [0usize, 4, 8] {
        let at = from * 48_000;
        let warm = at.min(48_000);
        let mut m = Meter::new(FS, 1);
        m.push(&x[at - warm..at], &[]);
        m.forget();
        m.push(&x[at..at + 4 * 48_000], &[]);
        sum.add(&m);
    }
    assert!((whole.integrated() - sum.integrated()).abs() < 0.02, "{} {}", whole.integrated(), sum.integrated());
}
