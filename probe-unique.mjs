// 找一句「全库唯一 + 在窗口内 + 位于某条长消息 4200 字之后」的短语，
// 这样搜出来的 total 必然是 1，跳转结果没有歧义。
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
for (let i = 0; i < 10; i += 1) if (__test.searchSession(best.sid, '的', 1, 32 * 1024 * 1024).done) break;
const entry = __test.sessionIndex.get(best.file);
const msgs = entry.messages;
const warm = __test.searchSession(best.sid, '我', 100, 32 * 1024 * 1024);
const W = warm.windowStart;
console.log('窗口起点 第 ' + W + ' 条 / 索引 ' + warm.indexed + ' 条\n');

const cn = /[\u4e00-\u9fa5A-Za-z0-9`_/.-]{12,}/;
const picks = [];
for (let i = msgs.length - 1; i >= W && picks.length < 6; i -= 1) {
  const t = msgs[i].text;
  if (t.length < 6000) continue;
  for (let from = 4300; from < t.length - 40 && picks.length < 6; from += 137) {
    const m = cn.exec(t.slice(from, from + 60));
    if (!m) continue;
    const phrase = m[0].slice(0, 14);
    // 全库唯一性：拿这句回查，total 必须是 1
    const r = __test.searchSession(best.sid, phrase, 10, 32 * 1024 * 1024);
    if (r.total !== 1) continue;
    if (!r.hits.length || r.hits[0].ordinal !== i + 1) continue;
    picks.push({ ordinal: i + 1, len: t.length, at: from + m.index, phrase });
  }
}

console.log('=== 全库唯一的测试句（total 应为 1）===');
picks.forEach((p, k) => {
  console.log('  ' + (k + 1) + ') 「' + p.phrase + '」');
  console.log('     第 ' + p.ordinal + ' 条，长 ' + p.len + ' 字，第 ' + p.at + ' 字处（旧上限 4000 之后）');
});
if (!picks.length) console.log('  没找到（这句都不唯一）');
