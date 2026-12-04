// 从「当前正在写的会话」里算出最近 30 轮的窗口，并挑出窗口内最老那条的独特片段。
// 用途：给用户一个真正落在窗口内的测试短语（之前的测试句已经过期，白测了两轮）。
import fs from 'node:fs';
import path from 'node:path';

const mod = await import('file:///' + path.join(process.cwd(), 'index.js').replace(/\\/g, '/'));
const { listSessions, searchSession } = mod.__test;

const sessions = listSessions();
if (!sessions.length) { console.log('没有会话'); process.exit(1); }

// 找最近被改写的那个会话＝当前会话（listSessions 给的是 updatedAt，不是文件路径）
const withTime = sessions.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
const cur = withTime[0];
console.log('当前会话:', cur.id);
console.log('标题:', String(cur.title || '').slice(0, 60));
console.log('updatedAt:', new Date(cur.updatedAt).toLocaleString(), ' 大小:', cur.bytes, 'B');

const sid = cur.id;
let r = null;
for (let i = 0; i < 40; i += 1) {
  r = searchSession(sid, '的', 8000, 32 * 1024 * 1024);
  if (r.done) break;
}
console.log('indexed=' + r.indexed, 'turnCount=' + r.turnCount, 'windowStart=' + r.windowStart, 'recentTurns=' + r.recentTurns);

const hits = r.hits || [];
const inWin = hits.filter((h) => h.ordinal >= (r.windowStart || 1));
console.log('窗口内命中 ' + inWin.length + ' 条 / 全部 ' + hits.length);

// 按 ordinal 升序，取窗口内最老的那条
inWin.sort((a, b) => a.ordinal - b.ordinal);
const oldest = inWin[0];
if (!oldest) { console.log('窗口内没有命中（不太可能）'); process.exit(0); }

console.log('\n窗口内最老的一条:');
console.log('  ordinal=' + oldest.ordinal + ' 轮=' + oldest.turn + ' 距底部 ' + (r.indexed - oldest.ordinal + 1) + ' 条');
console.log('  原文片段: ' + String(oldest.needle || '').slice(0, 160));

// 再从中间挑一条：最老那条可能在 DOM 里已被折叠，中间位置更稳
const mid = inWin[Math.floor(inWin.length / 2)];
if (mid && mid.ordinal !== oldest.ordinal) {
  console.log('\n窗口中段一条（备选测试）:');
  console.log('  ordinal=' + mid.ordinal + ' 轮=' + mid.turn + ' 距底部 ' + (r.indexed - mid.ordinal + 1) + ' 条');
  console.log('  原文片段: ' + String(mid.needle || '').slice(0, 160));
}
