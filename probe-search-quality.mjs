// 验证搜索质量修复：长消息尾部能否搜到；索引的到底是可见回答还是 reasoning
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __test } from './index.js';

const root = path.join(os.homedir(), '.dsh', 'sessions');
let best = null;
for (const proj of fs.readdirSync(root)) {
  const pd = path.join(root, proj);
  if (!fs.statSync(pd).isDirectory()) continue;
  for (const sid of fs.readdirSync(pd)) {
    const f = path.join(pd, sid, 'session.v4.jsonl.zstd');
    if (!fs.existsSync(f)) continue;
    const st = fs.statSync(f);
    if (!best || st.mtimeMs > best.mtimeMs) best = { file: f, sid, mtimeMs: st.mtimeMs };
  }
}

__test.sessionIndex.clear();
let r = null;
for (let i = 0; i < 10; i += 1) {
  r = __test.searchSession(best.sid, '的', 1, 32 * 1024 * 1024);
  if (r.done) break;
}
const entry = __test.sessionIndex.get(best.file);
if (!entry) { console.log('拿不到索引'); process.exit(1); }
const msgs = entry.messages;
console.log('索引消息数 ' + msgs.length + '，done=' + entry.done + '\n');

// ① 索引的是可见回答还是 reasoning
let reasoningFirst = 0;
for (const m of msgs) {
  if (m.role !== 'assistant') continue;
  if (/^(The user|I need to|Let me|I should|We need|Now |First,)/.test(m.text)) reasoningFirst += 1;
}
const assistants = msgs.filter((m) => m.role === 'assistant').length;
console.log('=== ① 索引内容检查 ===');
console.log('  assistant 消息 ' + assistants + ' 条，开头像英文思考的 ' + reasoningFirst + ' 条（趋近 0 才算修好）');

// ② 长消息尾部能否搜到
const longs = msgs.map((m, i) => ({ i, len: m.text.length })).filter((x) => x.len > 8000).sort((a, b) => b.len - a.len);
console.log('\n=== ② 长消息尾部搜索 ===');
console.log('  超过 8000 字的消息 ' + longs.length + ' 条');
if (!longs.length) { console.log('  没有可测样本'); process.exit(0); }
const target = longs[0];
const host = msgs[target.i];
const from = Math.min(6000, host.text.length - 40);
const needle = host.text.slice(from, from + 24).replace(/\s+/g, ' ').trim();
console.log('  样本：第 ' + (target.i + 1) + ' 条，长 ' + target.len + ' 字，取 offset ' + from + ' 处的 24 字');
console.log('  查询: ' + JSON.stringify(needle));

let found = null;
for (let i = 0; i < 6; i += 1) {
  found = __test.searchSession(best.sid, needle, 5, 32 * 1024 * 1024);
  if (found.done) break;
}
const hit = (found.hits || []).find((h) => h.ordinal === target.i + 1);
console.log('  命中: ' + (hit ? '是（第 ' + hit.ordinal + ' 条，第 ' + hit.turn + ' 轮）' : '否')) ;
console.log('  总命中数: ' + found.total);

// ③ 对照：4000 字以内的开头能否搜到
const head = host.text.slice(0, 24).replace(/\s+/g, ' ').trim();
const headRes = __test.searchSession(best.sid, head, 5, 32 * 1024 * 1024);
console.log('\n=== ③ 对照（开头 24 字）===');
console.log('  查询: ' + JSON.stringify(head) + '  → 命中 ' + headRes.total + ' 条');
