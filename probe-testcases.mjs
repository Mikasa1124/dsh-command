// 重挑测试句：两个都必须在窗口内（ordinal >= windowStart），且 A 的短语要超过 4000 字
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
console.log('窗口起点: 第 ' + W + ' 条，索引总数 ' + warm.indexed + '\n');

const cn = /[\u4e00-\u9fa5]{12,}/;

// A) 窗口内的长消息，短语取在第 4200 字之后（旧上限 4000 之后）
let pickA = null;
for (let i = msgs.length - 1; i >= W; i -= 1) {
  const t = msgs[i].text;
  if (t.length < 6000) continue;
  for (let from = 4200; from < t.length - 40; from += 100) {
    const m = cn.exec(t.slice(from, from + 40));
    if (m) { pickA = { ordinal: i + 1, len: t.length, at: from + m.index, phrase: m[0].slice(0, 12) }; break; }
  }
  if (pickA) break;
}

// B) 窗口内最早那一轮的用户提问（要翻最远）
let pickB = null;
for (let i = W - 1; i < msgs.length && !pickB; i += 1) {
  if (msgs[i].role === 'user' && msgs[i].text.length > 8) {
    pickB = { ordinal: i + 1, phrase: msgs[i].text.replace(/\s+/g, ' ').trim().slice(0, 14) };
  }
}
const bTurn = (warm.hits || []).find((h) => h.ordinal === (pickB && pickB.ordinal));

console.log('=== A) 长消息深处（验 4000 字截断修复）===');
if (pickA) {
  console.log('  搜: 「' + pickA.phrase + '」');
  console.log('  第 ' + pickA.ordinal + ' 条，长 ' + pickA.len + ' 字，第 ' + pickA.at + ' 字处');
  console.log('  若仍在 4000 截断下 → 0 命中');
} else console.log('  窗口内没有超过 6000 字的消息');

console.log('\n=== B) 窗口最早那一轮（验分页修复，要翻最多）===');
if (pickB) {
  console.log('  搜: 「' + pickB.phrase + '」');
  console.log('  第 ' + pickB.ordinal + ' 条' + (bTurn ? ' / 第 ' + bTurn.turn + ' 轮（共 ' + bTurn.turnCount + ' 轮）' : '') + '，距末尾 ' + (msgs.length - pickB.ordinal) + ' 条');
} else console.log('  没找到');
