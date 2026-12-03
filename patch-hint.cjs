// 把「没有匹配」的两处提示接上 slowHint()，避免新函数变成死代码
const fs = require('fs');
const file = 'client.template.js';
let t = fs.readFileSync(file, 'utf8');
const pairs = [
  ["return '最近 ' + RECENT_TURNS + ' 轮里没有匹配';",
   "return '最近 ' + RECENT_TURNS + ' 轮里没有匹配' + slowHint();"],
  ["return '最近 ' + RECENT_TURNS + ' 轮内没有，更早还有 ' + searchMeta.older + ' 条（不跳）';",
   "return '最近 ' + RECENT_TURNS + ' 轮内没有，更早还有 ' + searchMeta.older + ' 条（不跳）' + slowHint();"],
];
let n = 0;
for (const [a, b] of pairs) {
  if (!t.includes(a)) { console.log('没找到: ' + a.slice(0, 40)); continue; }
  t = t.split(a).join(b);
  n += 1;
}
fs.writeFileSync(file, t);
console.log('替换 ' + n + ' 处');
