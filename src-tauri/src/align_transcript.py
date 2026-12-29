# -*- coding: utf-8 -*-
# 最後更新：2026-12-26 07:02（台北時間）
# 誰幫忙的：Claude Code（Claude Opus 5.6）
# 修改摘要：跟語音辨識共用載入模型與字界修正
#
# 由 AI Podcast Cut 在執行期寫出（每次都會覆寫）。用法：
#   align_transcript.py 音檔 字幕檔 模型資料夾 輸出.json
# 不重新辨識：文字完全採用字幕檔，模型只用來算每個字的起訖時間。
# 輸出格式與 local_asr.py 相同。
import html, json, re, sys

from asr_common import SR, emit, load_model, loudness, tidy

TIME = r"(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})"
CUE_RE = re.compile(TIME + r"\s*-->\s*" + TIME)
MAX_WINDOW = 24.0   # 模型一次看 30 秒，留一點給前後
PAD = 0.6
MAX_DRIFT = 1.5     # 對齊結果離字幕時間太遠就不採信


def _sec(g):
    return int(g[0] or 0) * 3600 + int(g[1]) * 60 + int(g[2]) + int(g[3].ljust(3, "0")) / 1000


def parse_cues(raw):
    """SRT / VTT → [{s, e, text}]，依時間排序；空白與時間顛倒的略過。"""
    cues = []
    for block in re.split(r"\n\s*\n", raw.replace("\r\n", "\n").replace("\r", "\n")):
        lines = block.split("\n")
        at = next((i for i, l in enumerate(lines) if CUE_RE.search(l)), None)
        if at is None:
            continue
        g = CUE_RE.search(lines[at]).groups()
        s, e = _sec(g[:4]), _sec(g[4:])
        text = html.unescape(re.sub(r"<[^>]+>", "", " ".join(l.strip() for l in lines[at + 1:])))
        text = re.sub(r"\s+", " ", text).strip()
        if text and e > s:
            cues.append({"s": s, "e": e, "text": text})
    cues.sort(key=lambda c: (c["s"], c["e"]))
    return cues


def make_windows(cues):
    out, cur = [], []
    for c in cues:
        if cur and (c["e"] - cur[0]["s"] > MAX_WINDOW or c["s"] - cur[-1]["e"] > 5):
            out.append(cur)
            cur = []
        cur.append(c)
    if cur:
        out.append(cur)
    return out


def even_words(c):
    """退路：把字平均分配在這一句的時間裡。"""
    units = re.findall(r"[A-Za-z0-9']+\s*|\S\s*", c["text"]) or [c["text"]]
    d = (c["e"] - c["s"]) / len(units)
    return [[u, c["s"] + d * i, c["s"] + d * (i + 1)] for i, u in enumerate(units)]


def split_by_cue(window, aligned, offset):
    """整窗的對齊結果拆回每一句。文字對不起來就整窗退回平均分配。回傳退回的句數。"""
    chars = []
    for x in aligned:
        n = len(x["word"])
        d = (x["end"] - x["start"]) / max(1, n)
        for j, ch in enumerate(x["word"]):
            chars.append((ch, offset + x["start"] + d * j, offset + x["start"] + d * (j + 1), j == 0))
    ok = "".join(c[0] for c in chars) == "".join(c["text"] for c in window)
    pos = bad = 0
    for c in window:
        words = []
        if ok:
            for ch, s, e, first in chars[pos:pos + len(c["text"])]:
                if first or not words:
                    words.append([ch, s, e])
                else:
                    words[-1][0] += ch
                    words[-1][2] = e
            pos += len(c["text"])
        mids = [(w[1] + w[2]) / 2 for w in words]
        if not mids or min(mids) < c["s"] - MAX_DRIFT or max(mids) > c["e"] + MAX_DRIFT:
            bad += 1
            words = even_words(c)
        c["w"] = words
    return bad


def to_doc(cues, duration):
    # 字幕是人給的，視為已確認：信心一律 1，才不會整集被標成「含糊」。
    return {
        "model": "匯入的逐字稿", "language": "zh", "duration_sec": duration, "segment_is_sentence": True,
        "segments": [{
            "id": i, "start": c["w"][0][1], "end": c["w"][-1][2], "text": c["text"],
            "avg_logprob": 0.0, "no_speech_prob": 0.0, "compression_ratio": 1.0,
            "words": [{"start": w[1], "end": w[2], "word": w[0], "probability": 1.0} for w in c["w"]],
        } for i, c in enumerate(cues)],
    }


def main():
    audio_path, sub_path, model_path, out_path = sys.argv[1:5]
    raw = open(sub_path, "rb").read()
    for enc in ("utf-8-sig", "utf-16", "cp950"):
        try:
            cues = parse_cues(raw.decode(enc))
            break
        except UnicodeError:
            continue
    else:
        cues = []
    if not cues:
        emit(event="error", message="這個檔案裡讀不到字幕（只支援 SRT / VTT）")
        return 5
    try:
        import numpy as np
        from faster_whisper.audio import decode_audio, pad_or_trim
        from faster_whisper.tokenizer import Tokenizer
    except Exception as e:
        emit(event="error", message="faster-whisper 未安裝：%s" % e)
        return 2

    audio = decode_audio(audio_path, sampling_rate=SR)
    duration = len(audio) / SR
    if cues[-1]["e"] > duration + 5:
        emit(event="error", message="逐字稿比音檔長（%.0f 秒對 %.0f 秒），可能不是同一個檔" % (cues[-1]["e"], duration))
        return 6
    cues = [c for c in cues if c["s"] < duration]
    emit(event="status", message="載入對齊模型")
    try:
        model = load_model(model_path, gpu=sys.platform == "darwin")
    except Exception as e:
        emit(event="error", message="模型載入失敗：%s" % e)
        return 3
    tok = Tokenizer(model.hf_tokenizer, True, task="transcribe", language="zh")

    windows = make_windows(cues)
    bad = 0
    for k, w in enumerate(windows):
        a = max(0.0, w[0]["s"] - PAD)
        b = min(duration, w[-1]["e"] + PAD, a + 30)
        feat = model.feature_extractor(audio[int(a * SR):int(b * SR)])
        tokens = [t for c in w for t in tok.encode(c["text"])]
        aligned = []
        if len(tokens) < 440:  # 模型一次最多 448 個 token
            enc = model.encode(pad_or_trim(feat, 3000))
            aligned = model.find_alignment(tok, [tokens], enc, min(feat.shape[-1], 3000))[0]
        bad += split_by_cue(w, aligned, a)
        emit(event="progress", pct=min(99, int((k + 1) / len(windows) * 100)))

    tidy([w for c in cues for w in c["w"]], loudness(audio, np), np)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(to_doc(cues, duration), f, ensure_ascii=False)
    emit(event="done", segments=len(cues), estimated=bad)
    return 0


if __name__ == "__main__":
    sys.exit(main())
