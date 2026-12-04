// 挑一个「能撑十几轮」的测试句：从窗口中段取，且优先选带 Markdown 标记的消息
// （带格式的原文才是真正考验 contentOnly 那条链路的情形）。
// 之前的错误：每次挑窗口最老那条，会话每多一轮它就滑出窗口，白测两回。
import path from 'node:path';
import fs from 'node:fs';

const mod = await import('file:///' + path.join(process.cwd(), 'index.js').replace(/\\/g, '/'));
const { listSessions, searchSession } = mod.__test;

const cur = listSessions().slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
let r = null;
for (let i = 0; i < 60; i += 1) {
  r = searchSession(cur.id, '的', 8000, 32 * 1024 * 1024);
  if (r.done) break;
}

const winStart = r.windowStart || 1;
const turns = r.turnCount || 30;
const inWin = (r.hits || []).filter((h) => h.ordinal >= winStart);
console.log(`会话 ${cur.id.slice(0, 24)}…  indexed=${r.indexed}  窗口 ${winStart}→${r.indexed}  共 ${turns} 轮`);
console.log(`窗口内命中 ${inWin.length} 条（query=的）`);

// 目标：轮次落在窗口中段（第 8~16 轮），距底部足够远，但不会一两天就滑出去
const mid = inWin
  .filter((h) => h.turn >= Math.max(1, Math.floor(turns * 0.25)) && h.turn <= Math.floor(turns * 0.55))
  .sort((a, b) => b.ordinal - a.ordinal);
console.log(`中段候选 ${mid.length} 条`);

// 优先带 Markdown 标记的（** ` > | ），那才是 contentOnly 要处理的情形
const marked = mid.filter((h) => /[*`>|\]]/.test(String(h.needle || '')));
const pick = (marked.length ? marked : mid)[0];

if (!pick) { console.log('没有合适的候选，换个 query'); process.exit(0); }

const back = r.indexed - pick.ordinal + 1;
console.log('\n=== 这次请搜这句 ===');
// 给用户的输入：取 needle 里最长的一段「纯内容」，避免让用户敲 Markdown 符号
const plain = String(pick.needle || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
console.log('  ' + plain.slice(0, 40));
console.log('\n位置: 第 ' + pick.ordinal + ' 条 / 距底部 ' + back + ' 条 / 窗口内第 ' + pick.turn + ' 轮');
console.log('原文片段（含标记，这才是实际要比对的）:');
console.log('  ' + String(pick.needle || '').slice(0, 150));
