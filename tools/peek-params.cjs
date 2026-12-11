// 扫描前端 bundle，找出它从 URL / localStorage 读哪些键——用来判断能否直接深链到某个会话
const fs = require('node:fs');
const path = require('node:path');

const roots = [
  'D:/dsh/resources/app/dsh/node_modules/@deepseek-ai/dsh-web-frontend',
  'D:/dsh/resources/app/dsh/node_modules/@deepseek-ai/dsh-web-app',
  'D:/dsh/resources/app/dsh/node_modules/@deepseek-ai/dsh-web',
];

const params = new Set();
const storageKeys = new Set();
let scanned = 0;

function walk(dir, depth) {
  if (depth > 6) return;
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p, depth + 1); continue; }
    if (!/\.(js|mjs|cjs|html)$/i.test(e.name)) continue;
    let s;
    try { s = fs.readFileSync(p, 'utf8'); } catch { continue; }
    scanned += 1;
    const re1 = /searchParams\.get\(\s*["']([^"']+)["']/g;
    let m;
    while ((m = re1.exec(s))) params.add(m[1]);
    const re2 = /(?:localStorage|sessionStorage)\.(?:getItem|setItem)\(\s*["']([^"']+)["']/g;
    while ((m = re2.exec(s))) storageKeys.add(m[1]);
  }
}

for (const r of roots) walk(r, 0);

console.log('  扫描文件 ' + scanned);
console.log('  URL 参数: ' + (params.size ? [...params].join(', ') : '(无)'));
console.log('  本地存储键: ' + (storageKeys.size ? [...storageKeys].slice(0, 40).join(', ') : '(无)'));
