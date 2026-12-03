// 看清 .gitignore、待提交内容和 diff，别把备份/密钥带上远端。
import fs from 'node:fs';
import path from 'node:path';

const repo = 'C:/Users/lai.zx/Documents/deepseek-harness/default-workspace/dsh-mikasa-pet';
const gi = path.join(repo, '.gitignore');
const raw = fs.readFileSync(gi);
console.log('.gitignore ' + raw.length + ' 字节');
const text = raw.toString('utf8');
console.log('前 800 字符：');
console.log(text.slice(0, 800));
console.log('\n是否含 bak 规则: ' + (/bak/.test(text) ? '有' : '没有'));
console.log('是否含 tgz 规则: ' + (/tgz/.test(text) ? '有' : '没有'));
