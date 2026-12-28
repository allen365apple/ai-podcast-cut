// 最後更新：2026-12-28 19:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：讀 WAV 檔頭的部分拆出來，多聲道的錄音也看得懂
//! 聲音資料的唯一入口：把任何音檔變成「48 kHz 立體聲、隨便從哪一格讀都行」。
//!
//! 時間軸的播放與輸出都從這裡拿，所以聽到的跟輸出的是同一份樣本。
//! 48 kHz 的 WAV 直接讀原檔；其他格式先用 ffmpeg 解成暫存 WAV（只做一次）。
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, OnceLock};
use std::time::UNIX_EPOCH;

use parking_lot::Mutex;
use tauri::AppHandle;

use crate::error::{AppError, AppResult};
use crate::ffmpeg::FfmpegBins;
use crate::{proc, store};

pub const SR: u32 = 48_000;
/// 解出來的暫存檔總共最多留這麼大，超過就從最久沒用的開始刪。
const CACHE_MAX: u64 = 20 << 30;
/// 短的檔案（配樂、音效）留浮點，解碼後超過 0 dBFS 的峰值才不會被切平；長的用 16 位元省空間。
const FLOAT_MAX_SECS: f64 = 900.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Sample {
    I16,
    I24,
    I32,
    F32,
}

impl Sample {
    fn bytes(self) -> usize {
        match self {
            Sample::I16 => 2,
            Sample::I24 => 3,
            _ => 4,
        }
    }

    fn value(self, b: &[u8]) -> f32 {
        match self {
            Sample::I16 => i16::from_le_bytes([b[0], b[1]]) as f32 / 32_768.0,
            Sample::I24 => (i32::from_le_bytes([0, b[0], b[1], b[2]]) >> 8) as f32 / 8_388_608.0,
            Sample::I32 => (i32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f64 / 2_147_483_648.0) as f32,
            Sample::F32 => f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct Layout {
    /// 樣本從檔案的第幾個 byte 開始。
    data: u64,
    frames: u64,
    ch: usize,
    sample: Sample,
}

fn u16le(b: &[u8]) -> u16 {
    u16::from_le_bytes([b[0], b[1]])
}
fn u32le(b: &[u8]) -> u32 {
    u32::from_le_bytes([b[0], b[1], b[2], b[3]])
}

/// 能直接讀的 WAV（48 kHz、單或雙聲道、沒壓縮）才回 Some。RF64（超過 4 GB）也認得。
fn layout(f: &mut File) -> std::io::Result<Option<Layout>> {
    Ok(wav_of(f)?.filter(|w| w.rate == SR && (1..=2).contains(&w.ch)).map(|w| Layout { data: w.data, frames: w.frames, ch: w.ch, sample: w.sample }))
}

/// 沒壓縮的 WAV 的樣子，幾聲道、多少取樣率都認（分軌錄音一個檔十幾聲道）。
#[derive(Debug, Clone, Copy)]
pub(crate) struct Wav {
    /// 樣本從檔案的第幾個 byte 開始。
    pub data: u64,
    pub frames: u64,
    pub ch: usize,
    pub rate: u32,
    pub(crate) sample: Sample,
}

impl Wav {
    /// 一個樣本幾個 byte。
    pub fn width(&self) -> usize {
        self.sample.bytes()
    }
    /// 樣本是浮點數（不是整數）。
    pub fn float(&self) -> bool {
        self.sample == Sample::F32
    }
    /// 一個樣本的 byte → −1…1。
    pub fn value(&self, b: &[u8]) -> f32 {
        self.sample.value(b)
    }
}

pub(crate) fn wav_of(f: &mut File) -> std::io::Result<Option<Wav>> {
    let len = f.metadata()?.len();
    let mut head = [0u8; 12];
    if f.read_exact(&mut head).is_err() || !matches!(&head[0..4], b"RIFF" | b"RF64") || &head[8..12] != b"WAVE" {
        return Ok(None);
    }
    let mut at = 12u64;
    let mut big = 0u64;
    let mut fmt: Option<(usize, Sample, u32)> = None;
    while at + 8 <= len {
        f.seek(SeekFrom::Start(at))?;
        let mut h = [0u8; 8];
        f.read_exact(&mut h)?;
        let size = u32le(&h[4..8]) as u64;
        let body = at + 8;
        match &h[0..4] {
            b"ds64" => {
                let mut b = [0u8; 16];
                f.read_exact(&mut b)?;
                big = u64::from_le_bytes(b[8..16].try_into().expect("8 bytes"));
            }
            b"fmt " => {
                let mut b = vec![0u8; size.min(40) as usize];
                f.read_exact(&mut b)?;
                if b.len() < 16 {
                    return Ok(None);
                }
                // WAVE_FORMAT_EXTENSIBLE：真正的格式寫在後面的 GUID 前兩個 byte
                let tag = if u16le(&b) == 0xFFFE && b.len() >= 26 { u16le(&b[24..]) } else { u16le(&b) };
                let sample = match (tag, u16le(&b[14..])) {
                    (1, 16) => Sample::I16,
                    (1, 24) => Sample::I24,
                    (1, 32) => Sample::I32,
                    (3, 32) => Sample::F32,
                    _ => return Ok(None),
                };
                let ch = u16le(&b[2..]) as usize;
                if ch == 0 {
                    return Ok(None);
                }
                fmt = Some((ch, sample, u32le(&b[4..])));
            }
            b"data" => {
                let Some((ch, sample, rate)) = fmt else { return Ok(None) };
                // 錄到一半沒收尾的檔案，長度會是 0 或 0xFFFFFFFF：以檔案實際大小為準
                let said = if size == 0xFFFF_FFFF { big } else { size };
                let room = len - body;
                let bytes = if said == 0 { room } else { said.min(room) };
                return Ok(Some(Wav { data: body, frames: bytes / (ch * sample.bytes()) as u64, ch, rate, sample }));
            }
            _ => {}
        }
        at = body + size + (size & 1);
    }
    Ok(None)
}

pub struct Reader {
    f: File,
    l: Layout,
    buf: Vec<u8>,
}

impl Reader {
    /// 不是能直接讀的 WAV 就回 None。
    pub fn open(path: &Path) -> AppResult<Option<Self>> {
        let mut f = File::open(path)?;
        Ok(layout(&mut f)?.map(|l| Reader { f, l, buf: Vec::new() }))
    }

    pub fn frames(&self) -> u64 {
        self.l.frames
    }

    /// 從第 start 格開始讀滿 out（左右交錯）；檔案以外的地方是 0。單聲道左右放一樣的。
    pub fn read(&mut self, start: i64, out: &mut [f32]) -> AppResult<()> {
        out.fill(0.0);
        let want = (out.len() / 2) as i64;
        let from = start.max(0);
        let to = (start + want).min(self.l.frames as i64);
        if to <= from {
            return Ok(());
        }
        let step = self.l.ch * self.l.sample.bytes();
        self.buf.resize((to - from) as usize * step, 0);
        self.f.seek(SeekFrom::Start(self.l.data + from as u64 * step as u64))?;
        self.f.read_exact(&mut self.buf)?;
        let one = self.l.sample.bytes();
        let kind = self.l.sample;
        let value = |b: &[u8]| -> f32 { kind.value(b) };
        let skip = (from - start) as usize * 2;
        for (frame, o) in self.buf.chunks_exact(step).zip(out[skip..].chunks_exact_mut(2)) {
            o[0] = value(frame);
            o[1] = if self.l.ch == 2 { value(&frame[one..]) } else { o[0] };
        }
        Ok(())
    }
}

type Ready = HashMap<PathBuf, (u64, u128, PathBuf)>;

fn known() -> &'static Mutex<Ready> {
    static M: OnceLock<Mutex<Ready>> = OnceLock::new();
    M.get_or_init(Default::default)
}

/// 同一個檔案同時只解一次。
fn gate(path: &Path) -> Arc<tokio::sync::Mutex<()>> {
    static M: OnceLock<Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>>> = OnceLock::new();
    M.get_or_init(Default::default).lock().entry(path.to_path_buf()).or_default().clone()
}

/// 給一個音檔，回傳可以直接讀的 WAV 在哪（原檔，或解好的暫存檔）。
pub async fn ready(app: &AppHandle, bins: impl std::future::Future<Output = AppResult<FfmpegBins>>, src: &str) -> AppResult<PathBuf> {
    let path = PathBuf::from(src);
    let meta = std::fs::metadata(&path)?;
    let stamp = (meta.len(), meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos()));
    let hit = || known().lock().get(&path).filter(|(l, t, p)| (*l, *t) == stamp && p.exists()).map(|(_, _, p)| p.clone());
    if let Some(p) = hit() {
        return Ok(p);
    }
    let g = gate(&path);
    let _one = g.lock().await;
    if let Some(p) = hit() {
        return Ok(p);
    }
    let out = if Reader::open(&path)?.is_some() {
        path.clone()
    } else {
        let dir = store::app_cache_dir(app)?.join("pcm");
        std::fs::create_dir_all(&dir)?;
        let key = blake3::hash(format!("{src}|{}|{}", stamp.0, stamp.1).as_bytes()).to_hex();
        let out = dir.join(format!("{}.wav", &key[..32]));
        if !out.exists() {
            decode(&bins.await?, &path, &out).await?;
            trim_cache(&dir, &out);
        }
        out
    };
    known().lock().insert(path, (stamp.0, stamp.1, out.clone()));
    Ok(out)
}

async fn decode(bins: &FfmpegBins, src: &Path, out: &Path) -> AppResult<()> {
    let probe = crate::ffmpeg::probe(bins, &src.to_string_lossy()).await?;
    let ch = probe.audio.as_ref().map_or(2, |a| a.channels);
    let part = out.with_extension("part");
    let mut c = proc::cmd(&bins.ffmpeg);
    c.args(["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i"]);
    c.arg(src);
    c.args(["-map", "0:a:0", "-vn", "-ar", "48000"]);
    if ch > 2 {
        c.args(["-ac", "2"]);
    }
    let float = probe.duration_ms as f64 / 1000.0 <= FLOAT_MAX_SECS;
    c.args(["-c:a", if float { "pcm_f32le" } else { "pcm_s16le" }, "-rf64", "auto", "-f", "wav"]);
    c.arg(&part);
    c.stdout(Stdio::null()).stderr(Stdio::piped()).kill_on_drop(true);
    let r = c.output().await.map_err(|e| AppError::Ffmpeg(format!("解碼啟動失敗：{e}")))?;
    if !r.status.success() {
        let _ = std::fs::remove_file(&part);
        return Err(AppError::Ffmpeg(format!("解碼失敗（{}）：{}", src.display(), String::from_utf8_lossy(&r.stderr).trim())));
    }
    std::fs::rename(&part, out)?;
    Ok(())
}

/// 暫存檔太多就刪掉最久沒用的；剛解好的這個留著。
fn trim_cache(dir: &Path, keep: &Path) {
    let Ok(list) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<_> = list
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            Some((m.accessed().or(m.modified()).ok()?, m.len(), e.path()))
        })
        .filter(|(_, _, p)| p.extension().is_some_and(|x| x == "wav"))
        .collect();
    files.sort();
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    for (_, len, p) in files {
        if total <= CACHE_MAX {
            break;
        }
        if p != keep && std::fs::remove_file(&p).is_ok() {
            total -= len;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(tag: u16, bits: u16, ch: u16, sr: u32, data: &[u8], extensible: bool) -> Vec<u8> {
        let block = ch * bits / 8;
        let mut fmt = Vec::new();
        for v in [if extensible { 0xFFFE } else { tag }, ch] {
            fmt.extend(v.to_le_bytes());
        }
        fmt.extend(sr.to_le_bytes());
        fmt.extend((sr * block as u32).to_le_bytes());
        fmt.extend(block.to_le_bytes());
        fmt.extend(bits.to_le_bytes());
        if extensible {
            fmt.extend(22u16.to_le_bytes());
            fmt.extend(bits.to_le_bytes());
            fmt.extend(3u32.to_le_bytes());
            fmt.extend(tag.to_le_bytes());
            fmt.extend([0u8; 14]);
        }
        let mut f = b"RIFF\0\0\0\0WAVE".to_vec();
        // 前面塞一個奇數長度的區塊，要跳得過去
        f.extend(b"JUNK\x03\0\0\0abc\0");
        f.extend(b"fmt ");
        f.extend((fmt.len() as u32).to_le_bytes());
        f.extend(fmt);
        f.extend(b"data");
        f.extend((data.len() as u32).to_le_bytes());
        f.extend(data);
        f
    }

    fn open(name: &str, bytes: &[u8]) -> Option<Reader> {
        let p = std::env::temp_dir().join(format!("pcm-test-{}-{name}.wav", std::process::id()));
        std::fs::write(&p, bytes).unwrap();
        let r = Reader::open(&p).unwrap();
        std::fs::remove_file(&p).unwrap();
        r
    }

    fn all(mut r: Reader, start: i64, frames: usize) -> Vec<f32> {
        let mut out = vec![9.0; frames * 2];
        r.read(start, &mut out).unwrap();
        out
    }

    #[test]
    fn reads_every_sample_format() {
        let half = [0x00, 0x40, 0x00, 0xC0];
        assert_eq!(all(open("i16", &wav(1, 16, 2, SR, &half, false)).unwrap(), 0, 1), [0.5, -0.5]);
        assert_eq!(all(open("i24", &wav(1, 24, 2, SR, &[0, 0, 0x40, 0, 0, 0xC0], true)).unwrap(), 0, 1), [0.5, -0.5]);
        assert_eq!(all(open("i32", &wav(1, 32, 1, SR, &[0, 0, 0, 0x40], false)).unwrap(), 0, 1), [0.5, 0.5]);
        assert_eq!(all(open("f32", &wav(3, 32, 1, SR, &1.25f32.to_le_bytes(), true)).unwrap(), 0, 1), [1.25, 1.25]);
    }

    #[test]
    fn outside_the_file_is_silence() {
        let data: Vec<u8> = [16384i16, 8192].iter().flat_map(|v| v.to_le_bytes()).collect();
        let r = || open("edge", &wav(1, 16, 1, SR, &data, false)).unwrap();
        assert_eq!(r().frames(), 2);
        assert_eq!(all(r(), -1, 4), [0.0, 0.0, 0.5, 0.5, 0.25, 0.25, 0.0, 0.0]);
        assert_eq!(all(r(), 5, 1), [0.0, 0.0]);
    }

    #[test]
    fn other_rates_and_files_need_decoding() {
        assert!(open("441", &wav(1, 16, 2, 44_100, &[0; 8], false)).is_none());
        assert!(open("6ch", &wav(1, 16, 6, SR, &[0; 24], false)).is_none());
        assert!(open("mp3", b"ID3\x04 not a wav at all").is_none());
    }

    #[test]
    fn unfinished_recording_uses_the_file_size() {
        let mut f = wav(1, 16, 1, SR, &[0, 0x40, 0, 0x40], false);
        let at = f.len() - 8;
        f[at..at + 4].copy_from_slice(&0u32.to_le_bytes());
        assert_eq!(open("open", &f).unwrap().frames(), 2);
    }
}
