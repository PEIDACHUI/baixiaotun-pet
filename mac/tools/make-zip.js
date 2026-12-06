// 把分发目录打成 zip，并保留 mac 需要的执行权限位（Windows 的压缩工具做不到这点）
// 用法: node make-zip.js <srcDir> <outZip>
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const [, , srcDir, outZip] = process.argv;
if (!srcDir || !outZip) {
  console.error("usage: node make-zip.js <srcDir> <outZip>");
  process.exit(1);
}

// ---- CRC32 ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---- 收集文件 ----
const files = [];
function walk(dir, prefix) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = prefix ? prefix + "/" + e.name : e.name;
    if (e.isDirectory()) {
      walk(full, rel);
    } else if (e.isFile()) {
      files.push({ full, rel });
    }
  }
}
walk(srcDir, "");

const EXEC_EXT = [".command", ".sh", ".bash"];

function dosDateTime(date) {
  const time =
    (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

const chunks = [];
const central = [];
let offset = 0;

for (const f of files) {
  const data = fs.readFileSync(f.full);
  const deflated = zlib.deflateRawSync(data, { level: 9 });
  const useDeflate = deflated.length < data.length;
  const body = useDeflate ? deflated : data;
  const method = useDeflate ? 8 : 0;
  const crc = crc32(data);
  const attrs = Buffer.from(f.rel, "utf8");
  const isAscii = /^[\x20-\x7e]*$/.test(f.rel);
  const flags = isAscii ? 0 : 0x0800;
  const dos = dosDateTime(fs.statSync(f.full).mtime);
  const mode = EXEC_EXT.includes(path.extname(f.rel).toLowerCase()) ? 0o100755 : 0o100644;

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(flags, 6);
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE(dos.time, 10);
  local.writeUInt16LE(dos.day, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(attrs.length, 26);
  local.writeUInt16LE(0, 28);

  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(0x031e, 4); // made by: unix, 3.0
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(flags, 8);
  cd.writeUInt16LE(method, 10);
  cd.writeUInt16LE(dos.time, 12);
  cd.writeUInt16LE(dos.day, 14);
  cd.writeUInt32LE(crc, 16);
  cd.writeUInt32LE(body.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(attrs.length, 28);
  cd.writeUInt16LE(0, 30);
  cd.writeUInt16LE(0, 32);
  cd.writeUInt16LE(0, 34);
  cd.writeUInt16LE(0, 36);
  cd.writeUInt32LE((mode << 16) >>> 0, 38);
  cd.writeUInt32LE(offset, 42);

  chunks.push(local, attrs, body);
  central.push(Buffer.concat([cd, attrs]));
  offset += local.length + attrs.length + body.length;
}

const centralBuf = Buffer.concat(central);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(0, 4);
eocd.writeUInt16LE(0, 6);
eocd.writeUInt16LE(files.length, 8);
eocd.writeUInt16LE(files.length, 10);
eocd.writeUInt32LE(centralBuf.length, 12);
eocd.writeUInt32LE(offset, 16);
eocd.writeUInt16LE(0, 20);

fs.writeFileSync(outZip, Buffer.concat([...chunks, centralBuf, eocd]));
console.log(`zip -> ${outZip}  (${files.length} files, ${(fs.statSync(outZip).size / 1048576).toFixed(1)}MB)`);