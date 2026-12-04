// 验证查询归一化的盲区：原文是 `dsh-command`（带连字符、在反引号里），
// 用户敲的是 "dsh command"（空格），到底能不能匹配上。
import path from 'node:path';

const mod = await import('file:///' + path.join(process.cwd(), 'index.js').replace(/\\/g, '/'));
const { listSessions, searchSession } = mod.__test;
const cur = listSessions().slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];

const queries = [
  '先说结论 dsh command 这个名字在 npm 上已经被别人占了',   // 用户在面板里敲的（带空格）
  '先说结论 dsh-command 这个名字在 npm 上已经被别人占了',   // 与原文一致的连字符写法
  '这个名字在 npm 上已经被别人占了',
  '占位的还是一个 DSH 插件',
];

for (const q of queries) {
  let r = null;
  for (let i = 0; i < 60; i += 1) {
    r = searchSession(cur.id, q, 20, 32 * 1024 * 1024);
    if (r.done) break;
  }
  console.log('\nquery: ' + q);
  console.log('  hits=' + (r.hits || []).length + ' total=' + r.total + ' windowStart=' + r.windowStart);
  for (const h of (r.hits || []).slice(0, 4)) {
    console.log('    ordinal=' + h.ordinal + ' 轮=' + h.turn + ' role=' + h.role + '  ' + String(h.needle || '').slice(0, 60));
  }
}
