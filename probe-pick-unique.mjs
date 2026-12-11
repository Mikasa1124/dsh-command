// 挑一个「在窗口内只出现一次、且位于第 12~18 轮」的句子，用于自动化跳转验收。
// 为什么要挑唯一的：我每轮回复都会复述测试句，重复命中会让面板第一条变成我的复述。
import path from 'node:path';

const mod = await import('file:///' + path.join(process.cwd(), 'index.js').replace(/\\/g, '/'));
const { listSessions, searchSession } = mod.__test;
const cur = listSessions().slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];

const full = (q) => {
  let r = null;
  for (let i = 0; i < 80; i += 1) {
    r = searchSession(cur.id, q, 50, 32 * 1024 * 1024);
    if (r.done) break;
  }
  return r;
};

const base = full('的');
const winStart = base.windowStart;
const pool = (base.hits || []).filter((h) => h.turn >= 12 && h.turn <= 18 && h.ordinal >= winStart);
console.log(`会话窗口 ${winStart}→${base.indexed}  turnTotal=${base.turnTotal}  候选 ${pool.length}`);

for (const h of pool) {
  const raw = String(h.needle || '');
  // 取中间一段纯内容（避开开头结尾的省略号与标记）
  for (const len of [18, 15, 12]) {
    const start = Math.max(0, Math.floor(raw.length / 3));
    const frag = raw.slice(start, start + len + 10).replace(/[^\p{L}\p{N}]/gu, '');
    if (frag.length < len) continue;
    const probe = frag.slice(0, len);
    const r2 = full(probe);
    const inWin = (r2.hits || []).filter((x) => x.ordinal >= r2.windowStart);
    if (inWin.length === 1) {
      console.log('\n=== 唯一的深位测试句 ===');
      console.log('  查询: ' + probe);
      console.log('  轮次: 窗口内第 ' + h.turn + ' / ' + h.turnCount + '（绝对轮 ' + h.turnAbs + '）');
      console.log('  位置: ordinal=' + h.ordinal + '  距底部 ' + (r2.indexed - h.ordinal + 1) + ' 条');
      console.log('  原文: ' + raw.slice(0, 90));
      process.exit(0);
    }
  }
}
console.log('没有找到唯一片段');
