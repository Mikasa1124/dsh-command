// 新构建跑过哪些路径：重点看 via / idx / inView
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const diag = path.join(os.homedir(), '.dsh', 'dsh-command-diag.log');
const lines = fs.readFileSync(diag, 'utf8').trim().split('\n').filter(Boolean);
const evs = [];
for (const l of lines) {
  let o;
  try { o = JSON.parse(l); } catch { continue; }
  const iso = typeof o.at === 'string' ? o.at : new Date(o.at).toISOString();
  evs.push({ iso, o });
}
const since = evs.filter((e) => e.iso >= '2026-12-03T08:35:00.000Z');

const bj = (iso) => new Date(new Date(iso).getTime() + 8 * 3600e3).toISOString().slice(11, 19);
console.log('=== 装上新构建后的全部事件（' + since.length + ' 条）===');
for (const { iso, o } of since) {
  const { at, ...rest } = o;
  let s = JSON.stringify(rest);
  if (s.length > 300) s = s.slice(0, 300) + '…';
  console.log('  ' + bj(iso) + '  ' + s);
}

const jumps = since.filter((e) => /jump|reveal/.test(e.o.ev || ''));
console.log('\n=== 跳转结论 ===');
console.log('  jump-hit ' + jumps.filter((e) => e.o.ev === 'jump-hit').length +
  ' / jump-miss ' + jumps.filter((e) => e.o.ev === 'jump-miss').length +
  ' / reveal ' + jumps.filter((e) => e.o.ev === 'reveal').length);
const hits = jumps.filter((e) => e.o.ev === 'jump-hit');
if (hits.length) {
  const via = {};
  hits.forEach((e) => { via[e.o.via] = (via[e.o.via] || 0) + 1; });
  console.log('  via: ' + JSON.stringify(via));
  hits.forEach((e) => console.log('    ' + bj(e.iso) + '  via=' + e.o.via + ' idx=' + (e.o.idx === undefined ? '无' : e.o.idx) +
    ' ordinal=' + e.o.ordinal + ' total=' + e.o.total + ' rounds=' + e.o.rounds));
}
const rev = jumps.filter((e) => e.o.ev === 'reveal').pop();
if (rev) console.log('  最后一次 reveal: landed=' + rev.o.landed + ' inView=' + rev.o.inView + ' method=' + rev.o.method + ' height=' + rev.o.height);
