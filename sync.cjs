// 把工作区构建同步进 desktop profile，并校验哈希。
// 同步前先体检：被清零 / JSON 非法的文件绝不允许覆盖过去。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const src = __dirname;
const dest = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-command');
const files = ['client.js', 'index.js', 'package.json', 'cordis.patch.yml', 'README.md'];

const sha = (p) => crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex').slice(0, 12);

function zeroed(buf) {
  const n = Math.min(buf.length, 4096);
  if (n < 16) return false;
  let z = 0;
  for (let i = 0; i < n; i += 1) if (buf[i] === 0) z += 1;
  return z / n > 0.5;
}

function health(file, p) {
  const buf = fs.readFileSync(p);
  if (buf.length === 0) return '空文件';
  if (zeroed(buf)) return '文件被清零';
  if (file === 'package.json') {
    try { JSON.parse(buf.toString('utf8')); } catch (err) { return 'JSON 非法: ' + err.message; }
  }
  if (file === 'cordis.patch.yml' && !buf.toString('utf8').includes('dsh-command')) return '内容不对';
  if (file === 'client.js' && !buf.toString('utf8').includes('__ModuleLoader__')) return '不像客户端 bundle';
  if (file === 'client.js') {
    try { new Function(buf.toString('utf8')); } catch (err) { return '语法错误: ' + err.message; }
  }
  if (file === 'index.js') {
    const text = buf.toString('utf8');
    // profile 只带这五个文件，index.js 一旦 import 相对路径就会整个加载失败
    const rel = [...text.matchAll(/from '(\.[^']*)'/g)].map((m) => m[1]);
    if (rel.length) return '引用了相对模块 ' + rel.join(', ') + '（profile 不会带过去）';
    try { new Function(text.replace(/^\s*(import|export)\b.*$/gm, '')); } catch { /* 宿主的 ESM 语法这里不深究 */ }
  }
  return null;
}

fs.mkdirSync(dest, { recursive: true });

let bad = 0;
for (const f of files) {
  const a = path.join(src, f);
  const b = path.join(dest, f);
  if (!fs.existsSync(a)) {
    console.log(`跳过 ${f}（工作区没有）`);
    continue;
  }
  const problem = health(f, a);
  if (problem) {
    console.log(`拒绝 ${f}：${problem}`);
    bad += 1;
    continue;
  }
  fs.copyFileSync(a, b);
  const same = sha(a) === sha(b) && fs.statSync(a).size === fs.statSync(b).size;
  if (!same) bad += 1;
  console.log(`${same ? 'OK  ' : 'FAIL'} ${f.padEnd(18)} ${String(fs.statSync(b).size).padStart(7)}B  sha1=${sha(b)}`);
}
console.log(bad === 0 ? '\n同步完成，两份一致。' : `\n有 ${bad} 个文件有问题！`);
process.exit(bad === 0 ? 0 : 1);

// 版本化 URL 是不可变的：宿主启动时把 client.js 的 rev 记进清单，
// 之后覆盖文件，浏览器再按旧 rev 取会被拒（404）——
// 表现正是「web boot: 1 entry did not activate / import failed」。
// 所以只要应用在跑，就必须整机重启，光刷页面没用。
function appRunning() {
  try {
    const out = require('node:child_process').execSync(
      'tasklist /FI "IMAGENAME eq DeepSeek Harness.exe"',
      { encoding: 'utf8' },
    );
    return out.toLowerCase().indexOf('deepseek harness.exe') >= 0;
  } catch {
    return false;
  }
}

console.log('');
if (appRunning()) {
  console.log('⚠ DSH 正在运行 —— 同步后必须「退出应用再打开」（或点错误框里的重启），刷新页面一定失败。');
} else {
  console.log('DSH 没在运行，下次启动会直接读到新版本。');
}
