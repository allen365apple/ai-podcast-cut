// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放與輸出共用的聲音處理（降噪、壓縮器、EQ、響度）
// 把 src-tauri/sound-dsp 編成瀏覽器用的 src/sound/sound.wasm，並記下是從哪一版原始碼編的。
// 改了 sound-dsp 就要跑一次：npm run sound:build（需要 rustup target add wasm32-unknown-unknown）。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const CRATE = "src-tauri/sound-dsp";

/** 原始碼的指紋。註解與測試不影響編出來的東西，不算在內。 */
export function sourceHash() {
  const h = createHash("sha256");
  for (const f of readdirSync(join(CRATE, "src")).filter((x) => x.endsWith(".rs") && x !== "tests.rs").sort()) {
    const code = readFileSync(join(CRATE, "src", f), "utf8").split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith("//"));
    h.update(`${f}\n${code.join("\n")}\n`);
  }
  return h.digest("hex").slice(0, 16);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  execFileSync("cargo", ["rustc", "--release", "--lib", "--target", "wasm32-unknown-unknown", "--crate-type", "cdylib", "--", "-C", "target-feature=+simd128", "-C", "opt-level=3", "-C", "strip=symbols"], { cwd: CRATE, stdio: "inherit" });
  copyFileSync(join(CRATE, "target/wasm32-unknown-unknown/release/sound_dsp.wasm"), "src/sound/sound.wasm");
  writeFileSync("src/sound/sound.wasm.json", `${JSON.stringify({ source: sourceHash() })}\n`);
  console.log(`src/sound/sound.wasm ${(readFileSync("src/sound/sound.wasm").length / 1024).toFixed(0)} KB`);
}
