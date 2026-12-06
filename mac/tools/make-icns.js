// 用 PNG 生成 macOS 的 .icns 容器
// 用法: node make-icns.js <out.icns> <pngDir>
const fs = require("fs");
const path = require("path");

const [, , outPath, pngDir] = process.argv;

// type code → 像素尺寸
const ENTRIES = [
  ["ic07", 128],
  ["ic08", 256],
  ["ic09", 512],
  ["ic11", 32],
  ["ic12", 64],
  ["ic13", 256],
  ["ic14", 512],
];

const chunks = [];
for (const [type, size] of ENTRIES) {
  const file = path.join(pngDir, `icon_${size}.png`);
  if (!fs.existsSync(file)) continue;
  const png = fs.readFileSync(file);
  const head = Buffer.alloc(8);
  head.write(type, 0, 4, "ascii");
  head.writeUInt32BE(png.length + 8, 4);
  chunks.push(head, png);
}

const body = Buffer.concat(chunks);
const header = Buffer.alloc(8);
header.write("icns", 0, 4, "ascii");
header.writeUInt32BE(body.length + 8, 4);
fs.writeFileSync(outPath, Buffer.concat([header, body]));
console.log("icns ->", outPath, (body.length + 8) + " bytes");