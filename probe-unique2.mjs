// 验证候选测试句在当前会话里是否唯一（避免我自己复述造成第二条命中）
import path from 'node:path';

const mod = await import('file:///' + path.join(process.cwd(), 'index.js').replace(/\\/g, '/'));
const { listSessions, searchSession } = mod.__test;
const cur = listSessions().slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];

const cand = process.argv[2] || '文案改了 你的判断是对的 之前的描述会让别人以为它是搜索工具';
let r = null;
for (let i = 0; i < 80; i += 1) {
  r = searchSession(cur.id, cand, 50, 32 * 1024 * 1024);
  if (r.done) break;
}
console.log('会话:', cur.id.slice(0, 24) + '…', 'indexed=' + r.indexed, '窗口=' + r.windowStart + '→' + r.indexed);
console.log('查询:', cand);
console.log('窗口内命中:', (r.hits || []).length, '（1 = 唯一，最理想）');
for (const h of r.hits || []) {
  console.log('  ordinal=' + h.ordinal + ' 轮=' + h.turn + ' 距底部=' + (r.indexed - h.ordinal + 1) + '  ' + String(h.needle || '').slice(0, 70));
}
