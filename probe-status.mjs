// 装没装、验没验：只看事实
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const ws = 'C:/Users/lai.zx/Documents/deepseek-harness/default-workspace/dsh-command';
const pr = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-command');
const sha = (f) => (fs.existsSync(f) ? crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex').slice(0, 12) : '(缺)');

console.log('=== 装没装 ===');
for (const f of ['client.js', 'index.js']) {
  const a = sha(path.join(ws, f));
  const b = sha(path.join(pr, f));
  console.log('  ' + f.padEnd(11) + (a === b ? '已是最新' : '★未安装（profile 还是旧构建）') + '  工作区 ' + a + ' / profile ' + b);
}
const pm = fs.existsSync(path.join(pr, 'client.js')) ? fs.statSync(path.join(pr, 'client.js')).mtime.toISOString() : '-';
console.log('  profile client.js 时间: ' + pm);

console.log('\n=== 验没验：今天的跳转事件 ===');
const diag = path.join(os.homedir(), '.dsh', 'dsh-command-diag.log');
const lines = fs.readFileSync(diag, 'utf8').trim().split('\n').filter(Boolean);
const evs = [];
for (const l of lines) {
  let o;
  try { o = JSON.parse(l); } catch { continue; }
  const iso = typeof o.at === 'string' ? o.at : new Date(o.at).toISOString();
  evs.push({ iso, o });
}
const today = evs.filter((e) => e.iso >= '2026-12-03T08:35:00.000Z'); // 我上一轮改动之后
console.log('  上一轮改动之后的日志条数: ' + today.length);
for (const { iso, o } of today) {
  const bj = new Date(new Date(iso).getTime() + 8 * 3600e3).toISOString().slice(11, 19);
  const { at, ...rest } = o;
  let s = JSON.stringify(rest);
  if (s.length > 200) s = s.slice(0, 200) + '…';
  console.log('    ' + bj + '  ' + s);
}
const anyIdx = evs.some((e) => e.o.idx !== undefined);
console.log('\n  出现过带 idx 的跳转日志: ' + (anyIdx ? '是' : '否（说明新构建还没跑过跳转）'));
