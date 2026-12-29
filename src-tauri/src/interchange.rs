// 最後更新：2026-12-28 20:47（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：讀別的剪輯軟體匯出的時間軸檔（XML 直接讀；DaVinci 的 .drt 是壓縮檔，解開裡面的 XML）

//! 別的剪輯軟體匯出的時間軸檔：這裡只負責把檔案讀成文字，內容由前端解析（src/interchange/）。
//!
//! - `.xml`（Final Cut Pro 7 XML，Premiere / DaVinci 都能匯出）：一個文字檔。
//! - `.drt`（DaVinci Resolve 的時間軸檔）：zip，裡面幾個 XML。
//!
//! zip 自己讀：只要「存放」和「deflate」兩種，不為了它多帶一個套件。
use crate::error::{AppError, AppResult};
use serde::Serialize;
use std::io::Read;

/// 單一檔案最大這麼大（解開之後）。時間軸檔通常幾 MB。
const MAX_DOC: usize = 64 << 20;
/// 整包最多讀這麼多。
const MAX_TOTAL: usize = 192 << 20;
const MAX_ENTRIES: usize = 4096;

#[derive(Serialize, Debug, PartialEq)]
pub struct Doc {
    /// 在壓縮檔裡的路徑；不是壓縮檔就是檔名。
    pub name: String,
    pub text: String,
}

fn bad(why: &str) -> AppError {
    AppError::Io(format!("時間軸檔讀不懂：{why}"))
}

fn u16_at(b: &[u8], at: usize) -> Option<usize> {
    Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?) as usize)
}

fn u32_at(b: &[u8], at: usize) -> Option<usize> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?) as usize)
}

fn text_of(bytes: Vec<u8>) -> String {
    let s = String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned());
    s.strip_prefix('\u{feff}').map(str::to_owned).unwrap_or(s)
}

/// zip 裡的 XML。大小看目錄（檔尾那一份）：有些檔案開頭那一份的大小是 0，寫在資料後面。
fn unzip_xml(b: &[u8]) -> AppResult<Vec<Doc>> {
    // 目錄結尾的記號在檔尾，後面最多跟 64 KB 的註解
    let from = b.len().saturating_sub(22 + 65_535);
    let end = (from..=b.len().saturating_sub(22)).rev().find(|&i| b[i..].starts_with(b"PK\x05\x06")).ok_or_else(|| bad("壓縮檔不完整"))?;
    let (count, mut at) = (u16_at(b, end + 10).ok_or_else(|| bad("壓縮檔不完整"))?, u32_at(b, end + 16).ok_or_else(|| bad("壓縮檔不完整"))?);
    if count > MAX_ENTRIES || at == 0xffff_ffff {
        return Err(bad("壓縮檔太大"));
    }
    let mut docs = Vec::new();
    let mut total = 0usize;
    for _ in 0..count {
        let head = || bad("壓縮檔的目錄壞了");
        if !b.get(at..).is_some_and(|x| x.starts_with(b"PK\x01\x02")) {
            return Err(head());
        }
        let method = u16_at(b, at + 10).ok_or_else(head)?;
        let (packed, size) = (u32_at(b, at + 20).ok_or_else(head)?, u32_at(b, at + 24).ok_or_else(head)?);
        let (n, m, k) = (u16_at(b, at + 28).ok_or_else(head)?, u16_at(b, at + 30).ok_or_else(head)?, u16_at(b, at + 32).ok_or_else(head)?);
        let local = u32_at(b, at + 42).ok_or_else(head)?;
        let name = String::from_utf8_lossy(b.get(at + 46..at + 46 + n).ok_or_else(head)?).into_owned();
        at += 46 + n + m + k;
        if !name.to_ascii_lowercase().ends_with(".xml") {
            continue;
        }
        if size > MAX_DOC || total + size > MAX_TOTAL {
            return Err(bad("裡面的檔案太大"));
        }
        // 資料在開頭那一份的後面；它的檔名與附加欄位長度跟目錄的不一定一樣
        if !b.get(local..).is_some_and(|x| x.starts_with(b"PK\x03\x04")) {
            return Err(head());
        }
        let data = local + 30 + u16_at(b, local + 26).ok_or_else(head)? + u16_at(b, local + 28).ok_or_else(head)?;
        let raw = b.get(data..data + packed).ok_or_else(head)?;
        let bytes = match method {
            0 => raw.to_vec(),
            8 => {
                let mut out = Vec::with_capacity(size.min(MAX_DOC));
                // 多讀一個位元組：比目錄寫的還大就是壞檔（或故意做大的），不照單全收
                flate2::read::DeflateDecoder::new(raw).take(size as u64 + 1).read_to_end(&mut out).map_err(|e| bad(&format!("解不開「{name}」：{e}")))?;
                if out.len() > size {
                    return Err(bad("裡面的檔案比它說的大"));
                }
                out
            }
            _ => return Err(bad("不認得的壓縮方式")),
        };
        total += bytes.len();
        docs.push(Doc { name, text: text_of(bytes) });
    }
    if docs.is_empty() {
        return Err(bad("裡面沒有 XML"));
    }
    Ok(docs)
}

/// 讀一個時間軸檔。回裡面的 XML 文字（.drt 有好幾份）。
pub fn read(path: &str) -> AppResult<Vec<Doc>> {
    let p = std::path::Path::new(path);
    let size = std::fs::metadata(p).map_err(|_| AppError::NotFound(path.to_owned()))?.len();
    if size > MAX_DOC as u64 {
        return Err(bad("檔案太大"));
    }
    let bytes = std::fs::read(p).map_err(|e| AppError::Io(format!("讀不到檔案：{e}")))?;
    if bytes.starts_with(b"PK\x03\x04") {
        return unzip_xml(&bytes);
    }
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(vec![Doc { name, text: text_of(bytes) }])
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// 做一個 zip：每個檔案一筆（檔名、內容、要不要壓、大小是不是寫在資料後面）。
    fn zip(files: &[(&str, &[u8], bool, bool)]) -> Vec<u8> {
        let (mut out, mut dir) = (Vec::new(), Vec::new());
        for (name, body, deflate, late) in files {
            let packed = if *deflate {
                let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
                e.write_all(body).unwrap();
                e.finish().unwrap()
            } else {
                body.to_vec()
            };
            let at = out.len() as u32;
            let (method, flag) = (if *deflate { 8u16 } else { 0 }, if *late { 8u16 } else { 0 });
            let sizes = |late: bool| if late { (0u32, 0u32) } else { (packed.len() as u32, body.len() as u32) };
            let head = |sig: &[u8], extra: &[u8], (p, s): (u32, u32)| {
                let mut h = sig.to_vec();
                h.extend(extra);
                h.extend(20u16.to_le_bytes());
                h.extend(flag.to_le_bytes());
                h.extend(method.to_le_bytes());
                h.extend([0u8; 8]); // 時間、日期、crc
                h.extend(p.to_le_bytes());
                h.extend(s.to_le_bytes());
                h.extend((name.len() as u16).to_le_bytes());
                h
            };
            out.extend(head(b"PK\x03\x04", &[], sizes(*late)));
            out.extend(3u16.to_le_bytes()); // 附加欄位：只有開頭那一份有
            out.extend(name.as_bytes());
            out.extend([9u8, 9, 9]);
            out.extend(&packed);
            dir.extend(head(b"PK\x01\x02", &20u16.to_le_bytes(), sizes(false)));
            dir.extend([0u8; 12]); // 附加欄位、註解、磁碟、屬性
            dir.extend(at.to_le_bytes());
            dir.extend(name.as_bytes());
        }
        let at = out.len() as u32;
        out.extend(&dir);
        out.extend(b"PK\x05\x06");
        out.extend([0u8; 4]);
        out.extend((files.len() as u16).to_le_bytes());
        out.extend((files.len() as u16).to_le_bytes());
        out.extend((dir.len() as u32).to_le_bytes());
        out.extend(at.to_le_bytes());
        out.extend(0u16.to_le_bytes());
        out
    }

    #[test]
    fn reads_xml_out_of_a_zip() {
        let big = "<a>".repeat(5000);
        let z = zip(&[("project.xml", b"<p/>", false, false), ("Seq/一.xml", big.as_bytes(), true, true), ("thumb.png", b"\x89PNG", true, false)]);
        let docs = unzip_xml(&z).unwrap();
        assert_eq!(docs.len(), 2);
        assert_eq!(docs[0], Doc { name: "project.xml".into(), text: "<p/>".into() });
        assert_eq!((docs[1].name.as_str(), docs[1].text.len()), ("Seq/一.xml", big.len()));
    }

    #[test]
    fn refuses_broken_or_lying_archives() {
        let z = zip(&[("a.xml", b"<p/>", true, false)]);
        assert!(unzip_xml(&z[..z.len() - 5]).is_err());
        assert!(unzip_xml(&zip(&[("a.txt", b"x", false, false)])).is_err());
        // 目錄說解開是 1 個位元組，實際是 4 個
        let mut lie = z.clone();
        let dir = lie.windows(4).position(|w| w == b"PK\x01\x02").unwrap();
        lie[dir + 24..dir + 28].copy_from_slice(&1u32.to_le_bytes());
        assert!(unzip_xml(&lie).is_err());
    }

    #[test]
    fn plain_xml_is_read_as_is_without_bom() {
        let dir = std::env::temp_dir().join(format!("aicut-interchange-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("t.xml");
        std::fs::write(&p, "\u{feff}<xmeml/>").unwrap();
        assert_eq!(read(p.to_str().unwrap()).unwrap(), vec![Doc { name: "t.xml".into(), text: "<xmeml/>".into() }]);
        assert!(read(dir.join("none.xml").to_str().unwrap()).is_err());
    }
}
