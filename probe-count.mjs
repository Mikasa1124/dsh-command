// 用插件自己的解码路径量化「条」与「轮」。sessionIndex 的 key 是文件路径。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __test } from './index.js';

const REF_TURNS = 30;
const META = [
  /^Current runtime context\b/,
  /^Time sampled while preparing turn\b/,
  /^Image "[^"]+" \(sha256:/,
];
const isMeta = (t) => META.some((re) => re.test(String(t || '').trimStart()));

// 找最新的会话文件
const root = path.join(os.homedir(), '.dsh', 'sessions');
let best = null;
for (const proj of fs.readdirSync(root)) {
  const pd = path.join(root, proj);
  if (!fs.statSync(pd).isDirectory()) continue;
  for (const sid of fs.readdirSync(pd)) {
    const f = path.join(pd, sid, 'session.v4.jsonl.zstd');
    if (!fs.existsSync(f)) continue;
    const st = fs.statSync(f);
    if (!best || st.mtimeMs > best.mtimeMs) best = { file: f, sid, mtimeMs: st.mtimeMs, size: st.size };
  }
}
if (!best) { console.log('没有会话文件'); process.exit(1); }
console.log('最新会话文件: ' + best.file.replace(os.homedir(), '~'));
console.log('  体积 ' + (best.size / 1024 / 1024).toFixed(1) + ' MB，会话 id ' + best.sid + '\n');

__test.sessionIndex.clear();
const t0 = Date.now();
let r = null;
for (let i = 0; i < 8; i += 1) {
  r = __test.searchSession(best.sid, '的', 30, 32 * 1024 * 1024);
  if (r.done) break;
}
const entry = __test.sessionIndex.get(best.file);
if (!entry) { console.log('拿不到索引条目（done=' + (r && r.done) + '）'); process.exit(1); }
console.log('解码耗时 ' + (Date.now() - t0) + 'ms，done=' + entry.done + '\n');

const msgs = entry.messages;
const roles = {};
let metaUsers = 0;
for (const m of msgs) {
  roles[m.role] = (roles[m.role] || 0) + 1;
  if (m.role === 'user' && isMeta(m.text)) metaUsers += 1;
}

console.log('=== 存储层 ===');
for (const [k, v] of Object.entries(roles)) console.log('  ' + k.padEnd(20) + v);
console.log('  ' + '合计'.padEnd(18) + msgs.length + '   ← 提示里「第 X / N 条」的分解');
console.log('  ' + '元数据 user'.padEnd(17) + metaUsers);
console.log('  ' + '真实提问 user'.padEnd(15) + (roles.user - metaUsers) + '   ← 这才是「轮」');

// 每轮条数
const turns = [];
let cur = null;
for (let i = 0; i < msgs.length; i += 1) {
  const m = msgs[i];
  if (m.role === 'user' && !isMeta(m.text)) { cur = { start: i + 1, count: 1 }; turns.push(cur); continue; }
  if (cur) cur.count += 1;
}
const counts = turns.map((t) => t.count);
const s = [...counts].sort((a, b) => a - b);
const pk = (p) => s[Math.floor((s.length - 1) * p)];
console.log('\n=== 每轮条数（1 条提问 + 若干条回复分片）===');
console.log('  轮数 ' + turns.length);
console.log('  最少 ' + s[0] + ' / 中位 ' + pk(0.5) + ' / 平均 ' + (counts.reduce((a, b) => a + b, 0) / counts.length).toFixed(1) + ' / 最多 ' + s[s.length - 1]);
console.log('  最近 10 轮: ' + counts.slice(-10).join(', '));

const win = turns.slice(-REF_TURNS);
const winStart = win[0].start;
const span = msgs.length - winStart + 1;
console.log('\n=== 最近 ' + REF_TURNS + ' 轮的实际跨度 ===');
console.log('  第 ' + winStart + ' 条 → 第 ' + msgs.length + ' 条 = ' + span + ' 条');
console.log('  倍率 ' + (span / REF_TURNS).toFixed(1) + ' 条/轮（30 轮 ≠ 60 条）');
