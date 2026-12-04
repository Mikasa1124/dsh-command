// 把「查询归一化第三层」的断言插到 selftest 汇总行之前（幂等）
const fs = require('node:fs');

const file = 'selftest.mjs';
let t = fs.readFileSync(file, 'utf8');
if (t.includes('foldToRaw')) {
  console.log('  断言已存在，跳过');
  process.exit(0);
}

const anchor = "console.log('\\n' + (failures.length";
if (!t.includes(anchor)) {
  console.error('  找不到汇总行锚点');
  process.exit(1);
}

const block = `// 用户不会去敲 Markdown 标记：实测查「dsh command」（空格）只命中自己那条，
// 查「dsh-command」（连字符、与原文一致）反而 hits=0 —— 前两层归一化都漏。
check('查询归一化要有第三层：忽略全部标点的内容指纹', () => {
  if (!host.includes('fold: body0.toLowerCase()')) return '入库时没算内容指纹';
  if (!host.includes("const qFold = q.replace(/[^\\\\p{L}\\\\p{N}]+/gu, '');")) return '查询没算内容指纹';
  if (!host.includes('function foldToRaw(text, foldAt)')) return '缺指纹下标回推原文下标';
  if (!host.includes('if (at < 0 && qFold.length >= 2 && m.fold)')) return '指纹比对没接进搜索循环';
  if (!host.includes('span = rawEnd - rawAt + 1;')) return '指纹命中后跨度算错';
  return true;
});

`;

t = t.replace(anchor, block + anchor);
fs.writeFileSync(file, t);
console.log('  已插入断言');
