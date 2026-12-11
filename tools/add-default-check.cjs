// 把「默认选中原文」的断言插到 selftest 汇总行之前（幂等）
const fs = require('node:fs');

const file = 'selftest.mjs';
let t = fs.readFileSync(file, 'utf8');
if (t.includes('dupOldestOrdinal) {')) {
  console.log('  断言已存在，跳过');
  process.exit(0);
}

const anchor = "console.log('\\n' + (failures.length";
if (!t.includes(anchor)) {
  console.error('  找不到汇总行锚点');
  process.exit(1);
}

const block = `// 实测：复述过的测试句排在原文前面，回车就落到复述上。
// 标签能提示，但默认光标更省事——只要第一条属于「同内容多处」，光标就该落在最早那处。
check('同内容多命中时默认选中「原文」而不是最新那条', () => {
  if (!client.includes('first.hit.dupCount > 1 && !first.hit.dupOldest')) return '没有检测「第一条是复述」';
  if (!client.includes('first.hit.dupOldestOrdinal')) return '没有拿到原文序号';
  if (!client.includes('it.hit.ordinal === oldest')) return '没有按序号找到原文那一项';
  if (!client.includes('}, [query, open, items]);')) return '默认选中没有跟随 items 更新';
  // 旧的「一律选中第一条」不能留着，否则两者互相覆盖
  if (client.includes('useEffect(function () { setActive(0); }, [query, open]);')) return '旧的 setActive(0) 还在，会覆盖新逻辑';
  return true;
});

`;

t = t.replace(anchor, block + anchor);
fs.writeFileSync(file, t);
console.log('  已插入断言');
