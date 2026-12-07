// 把「重复命中标注」的断言插到 selftest 汇总行之前（幂等）
const fs = require('node:fs');

const file = 'selftest.mjs';
let t = fs.readFileSync(file, 'utf8');
if (t.includes('dupNote')) {
  console.log('  断言已存在，跳过');
  process.exit(0);
}

const anchor = "console.log('\\n' + (failures.length";
if (!t.includes(anchor)) {
  console.error('  找不到汇总行锚点');
  process.exit(1);
}

const block = `// 实测踩过：搜索句被我前一条消息原样复述过，面板按「最近优先」排，
// 回车落到复述上——用户看到的是「跳到你写的那条」，而不是原文。
// 所以命中必须标出「共几处 / 第几处 / 哪处最早」，让人能自己选对。
check('同一段文字多处命中时必须标出「原文」与「第几处」', () => {
  if (!host.includes('h.dupOldest = i === 0;')) return '宿主没标出最早一处';
  if (!host.includes('h.dupRank = i + 1;')) return '宿主没标出这是第几处';
  if (!host.includes('h.dupCount = ordered.length;')) return '宿主没标出同内容共几处';
  if (!host.includes('h.dupOldestOrdinal = ordered[0].ordinal;')) return '宿主没给出原文序号';
  if (!host.includes('delete h._dupKey;')) return '临时字段没清理，会漏进响应';
  if (!client.includes('function dupNote(hit)')) return '缺 dupNote 展示函数';
  if (!client.includes('原文（同内容 ')) return '最早一处没有明确标成原文';
  if (!client.includes('同内容第 ')) return '重复处没有标第几处';
  if (!client.includes('turnLabel(hit) + dupNote(hit)')) return 'dupNote 没接进列表标签';
  return true;
});

`;

t = t.replace(anchor, block + anchor);
fs.writeFileSync(file, t);
console.log('  已插入断言');
