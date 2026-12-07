// 把「重复命中」断言里的清理项与分组键检查补全（幂等）
const fs = require('node:fs');

const file = 'selftest.mjs';
let t = fs.readFileSync(file, 'utf8');

const oldLine = "  if (!host.includes('delete h._dupKey;')) return '临时字段没清理，会漏进响应';";
const newLines = [
  "  if (!host.includes('delete h._dupKey;')) return '临时字段没清理，会漏进响应';",
  "  if (!host.includes('delete h._spanFold;')) return '分组键字段没清理';",
  "  if (!host.includes('_spanFold: (function () {')) return '分组键没用「查询匹配到的文字」';",
  "  // 分组键必须是匹配到的那段文字：用带 ±60 上下文的 needle 分组，同一句话永远分不到一起",
  "  if (!host.includes(\"s.length >= 8 ? s : ''\")) return '分组键缺长度下限，短查询会被拆散';",
].join('\n');

if (!t.includes(oldLine)) {
  console.error('  找不到锚点');
  process.exit(1);
}
if (t.includes('delete h._spanFold;')) {
  console.log('  断言已是新版，跳过');
  process.exit(0);
}
t = t.replace(oldLine, newLines);
fs.writeFileSync(file, t);
console.log('  断言已补全');
