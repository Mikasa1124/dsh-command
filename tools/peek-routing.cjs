// 看前端怎么表达「当前会话」：hash 路由？pushState？还是内部状态 + localStorage
const fs = require('node:fs');
const path = require('node:path');

const roots = [
  'D:/dsh/resources/app/dsh/node_modules/@deepseek-ai/dsh-web-frontend',
  'D:/dsh/resources/app/dsh/node_modules/@deepseek-ai/dsh-web-app',
  'D:/dsh/resources/app/dsh/node_modules/@deepseek-ai/dsh-client-ui-plan',
];

const patterns = [
  /location\.hash/g,
  /history\.(pushState|replaceState)/g,
  /sessionId/g,
  /\bopenSession\b/g,
  /\bsessionStore\b/g,
];

const found = new Map();
let scanned = 0;

function walk(dir, depth) {
  if (depth > 6) return;
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p, depth + 1); continue; }
    if (!/\.(js|mjs|cjs)$/i.test(e.name)) continue;
    let s; try { s = fs.readFileSync(p, 'utf8'); } catch { continue; }
    scanned += 1;
    for (const re of patterns) {
      re.lastIndex = 0;
      const n = (s.match(re) || []).length;
      if (n) {
        const key = re.source;
        found.set(key, found.get(key) || { n: 0, files: [] });
        const rec = found.get(key);
        rec.n += n;
        if (rec.files.length < 3) rec.files.push(e.name + '(' + n + ')');
      }
    }
  }
}

for (const r of roots) walk(r, 0);
console.log('  扫描 ' + scanned + ' 个文件');
for (const [k, v] of found) console.log('  ' + k.padEnd(28) + ' 次数=' + v.n + '  ' + v.files.join(', '));
