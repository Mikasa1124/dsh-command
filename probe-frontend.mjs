// 到源码里找真相：这个滚动容器到底被什么逻辑接管。
import fs from 'node:fs';

const file = 'D:\\dsh\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-client-ui-conversation\\lib\\client.js';
const s = fs.readFileSync(file, 'utf8');
console.log('文件 ' + Math.round(s.length / 1024) + ' KB');

const plain = ['scrollTop', 'scrollTo(', 'scrollBy', 'scrollIntoView', 'overflowAnchor', 'scroll-behavior', 'smooth', 'ResizeObserver', 'MutationObserver', 'requestAnimationFrame', 'scrollHeight'];
console.log('\n=== 关键词出现次数 ===');
for (const p of plain) {
  let n = 0;
  let at = s.indexOf(p);
  while (at >= 0) { n += 1; at = s.indexOf(p, at + p.length); }
  console.log('  ' + p.padEnd(22) + n);
}

function ctx(key, before = 260, after = 400, max = 6) {
  const out = [];
  let at = s.indexOf(key);
  while (at >= 0 && out.length < max) {
    out.push(s.slice(Math.max(0, at - before), at + after).replace(/\s+/g, ' '));
    at = s.indexOf(key, at + key.length);
  }
  console.log('\n=== ' + key + ' 上下文 ' + out.length + ' 处 ===');
  out.forEach((t, i) => console.log('  [' + i + '] …' + t + '…'));
}

ctx('scrollTop', 300, 460, 8);
ctx('scrollBy', 200, 300, 3);
