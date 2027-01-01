// 最後更新：2027-01-02 05:02（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：用左上角的節目標誌做「應用程式」和桌面捷徑看到的圖示
//
// 用法：node scripts/make-studio-icon.mjs <輸出資料夾>，會寫出 studio-icon.png（1024）。
// 再用 npx tauri icon <studio-icon.png> -o <另一個資料夾>，只取 icon.icns、icon.ico、icon.png 放進 src-tauri/icons/。
// 標誌只有小圖：放大後每個顏色各自去糊邊，邊緣才會俐落。
import sharp from "sharp";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = resolve(root, "public/studio-logo.png");
const out = resolve(process.argv[2] ?? ".", "studio-icon.png");
const SIZE = 700;

const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const n = info.width * info.height;
// 原圖是黑底。兩層：亮的地方是外形（眼睛是洞，透出底色），紅色的額頭
const layer = { body: Buffer.alloc(n), red: Buffer.alloc(n) };
for (let i = 0; i < n; i++) {
  const [r, g, b, a] = data.subarray(i * 4, i * 4 + 4);
  layer.body[i] = (a * Math.max(r, g, b)) / 255;
  layer.red[i] = (a * Math.max(0, r - Math.max(g, b))) / 255;
}
const paint = async (mask, color) => {
  const big = await sharp(mask, { raw: { width: info.width, height: info.height, channels: 1 } })
    .resize(SIZE, SIZE, { kernel: "cubic" })
    .blur(7)
    .linear(12, -12 * 128 + 128)
    .toColourspace("b-w")
    .raw()
    .toBuffer();
  return sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: color } })
    .joinChannel(big, { raw: { width: SIZE, height: SIZE, channels: 1 } })
    .png()
    .toBuffer();
};
const plate = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3a3f"/><stop offset="1" stop-color="#17171a"/></linearGradient></defs>
  <rect x="100" y="100" width="824" height="824" rx="186" fill="url(#g)"/></svg>`);
const at = { left: (1024 - SIZE) / 2, top: (1024 - SIZE) / 2 + 4 };
await sharp(plate)
  .composite([
    { input: await paint(layer.body, "#f7f7f5"), ...at },
    { input: await paint(layer.red, "#ff2b2b"), ...at },
  ])
  .png()
  .toFile(out);
console.log(out);
