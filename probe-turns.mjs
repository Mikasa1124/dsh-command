// 真实会话上验证：命中返回的 turn / seg / turnCount 是否自洽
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
for (let i = 0; i < 8; i += 1) {
  r = __test.searchSession(best.sid, '深色', 12, 32 * 1024 * 1024);
  if (r.done) break;
}

console.log('会话 ' + best.sid.slice(0, 12) + '…  窗口起点(条)=' + r.windowStart + '  turns=' + r.turns + '  turnCount=' + r.turnCount);
console.log('命中 ' + r.total + ' 条，全部消息 ' + r.indexed + ' 条\n');
console.log('序号(条)  轮号   段号   角色      片段');
for (const h of r.hits.slice(0, 12)) {
  console.log(
    String(h.ordinal).padStart(7) + '  ' +
    String(h.turn).padStart(4) + '/' + String(h.turnCount).padEnd(3) +
    String(h.seg).padStart(4) + '   ' +
    String(h.role).padEnd(9) +
    String(h.snippet || '').replace(/\s+/g, ' ').slice(0, 34),
  );
}

// 自洽性检查：窗口内第一条真实提问应该是第 1 轮
const entry = __test.sessionIndex.get(best.file);
const m = entry.messages[r.windowStart - 1];
console.log('\n窗口起点那条消息的角色/开头: ' + m.role + ' / ' + String(m.text || '').replace(/\s+/g, ' ').slice(0, 40));
console.log('它的 turn 应为 1 → ' + (r.hits.length ? '（见上表，最小 turn=' + Math.min(...r.hits.map((h) => h.turn)) + '）' : '无命中'));
