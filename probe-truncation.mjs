// 1) 会话事件结构：assistant/message 的 content 块类型顺序
// 2) 有多少消息超过 4000 字（会被 MSG_MAX_CHARS 截断）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.join(os.homedir(), '.dsh', 'sessions');
let best = null;
for (const proj of fs.readdirSync(root)) {
  const pd = path.join(root, proj);
  if (!fs.statSync(pd).isDirectory()) continue;
  for (const sid of fs.readdirSync(pd)) {
    const f = path.join(pd, sid, 'session.v4.jsonl.zstd');
    if (!fs.existsSync(f)) continue;
    const st = fs.statSync(f);
    if (!best || st.mtimeMs > best.mtimeMs) best = { file: f, mtimeMs: st.mtimeMs };
  }
}

// 解压若干帧
const buf = fs.readFileSync(best.file);
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const starts = [];
for (let i = 0; i + 4 <= buf.length; i += 1) if (buf[i] === 0x28 && buf[i + 1] === 0xb5 && buf[i + 2] === 0x2f && buf[i + 3] === 0xfd) starts.push(i);
let text = '';
for (let k = 0; k < starts.length; k += 1) {
  const end = k + 1 < starts.length ? starts[k + 1] : buf.length;
  try { text += zlib.zstdDecompressSync(buf.subarray(starts[k], end)).toString('utf8'); } catch { break; }
}
const lines = text.split('\n').filter(Boolean);
console.log('帧数 ' + starts.length + '，事件行 ' + lines.length + '\n');

function firstStringDeep(v, d) {
  if (d > 5 || v == null) return null;
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) { for (const it of v) { const s = firstStringDeep(it, d + 1); if (s) return s; } return null; }
  if (typeof v === 'object') {
    for (const key of ['text', 'content', 'prompt', 'message', 'value', 'body']) if (key in v) { const s = firstStringDeep(v[key], d + 1); if (s) return s; }
    for (const key of Object.keys(v)) { const s = firstStringDeep(v[key], d + 1); if (s) return s; }
  }
  return null;
}

// 找一条 assistant/message 和一条 user/message 看结构
const show = (type, label) => {
  const line = lines.find((l) => { try { const e = JSON.parse(l); return String(e.type) === type; } catch { return false; } });
  if (!line) { console.log(label + ': 没找到'); return; }
  const e = JSON.parse(line);
  console.log('=== ' + label + ' ===');
  console.log('  顶层键: ' + Object.keys(e).join(', '));
  const data = e.data || e.payload;
  if (data && typeof data === 'object') {
    console.log('  data 键: ' + Object.keys(data).join(', '));
    const content = data.content;
    if (Array.isArray(content)) {
      console.log('  content 块数: ' + content.length + '，类型顺序: ' + content.map((c) => (c && (c.type || c.kind)) || '?').join(' → '));
      content.slice(0, 3).forEach((c, i) => {
        const s = firstStringDeep(c, 0) || '';
        console.log('    块' + i + ' type=' + (c && (c.type || c.kind)) + ' 长度=' + s.length + ' 开头=' + JSON.stringify(s.slice(0, 40)));
      });
    }
  }
  console.log('  firstStringDeep 取到: ' + JSON.stringify(String(firstStringDeep(data, 0) || '').slice(0, 60)));
  console.log('');
};
show('assistant/message', 'assistant/message');
show('user/message', 'user/message');

// 统计超长消息
let total = 0, over4k = 0, over10k = 0, maxLen = 0, truncatedChars = 0;
for (const l of lines) {
  let e;
  try { e = JSON.parse(l); } catch { continue; }
  const type = String(e.type || '');
  if (!/message/.test(type)) continue;
  const s = firstStringDeep(e.data || e.payload || e, 0);
  if (!s) continue;
  total += 1;
  const len = s.trim().length;
  maxLen = Math.max(maxLen, len);
  if (len > 4000) { over4k += 1; truncatedChars += len - 4000; }
  if (len > 10000) over10k += 1;
}
console.log('=== 截断影响 ===');
console.log('  消息总数 ' + total);
console.log('  超过 4000 字: ' + over4k + ' 条（占 ' + (over4k / total * 100).toFixed(1) + '%）');
console.log('  超过 10000 字: ' + over10k + ' 条');
console.log('  最长一条: ' + maxLen + ' 字');
console.log('  被丢掉的正文合计: ' + truncatedChars + ' 字（搜不到的就是这些）');
