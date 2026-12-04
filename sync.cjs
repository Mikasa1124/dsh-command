
// —— 作者本机运维脚本护栏 ——
{
  const user = String(process.env.USERNAME || process.env.USER || '').toLowerCase();
  if (user !== 'lai.zx' && process.env.DSH_COMMAND_LOCAL_OK !== '1') {
    console.error(
      '这是 dsh-command 作者本机专用的运维脚本，会直接改写 ~/.dsh/profiles/desktop。\n' +
        '别人的机器上请改用 DSH 设置 → 插件 → 安装（见 INSTALL-FOR-AI.md）。\n' +
        '确实要执行请设置环境变量 DSH_COMMAND_LOCAL_OK=1。'
    );
    process.exit(3);
  }
}

// 把工作区构建同步进 desktop profile，并校验哈希。
//
// 铁律（2026-12-02 的事故换来的）：
//   DSH 运行时覆盖 node_modules 下被监视的插件文件，会触发插件树热重载；
//   dsh-desktop-host 的重载路径有 bug（在已销毁的 context 上 ctx.plugin()），
//   一崩就是「Web authentication failed」——应用打不开。所以运行中默认拒绝同步。
//
// 用法：
//   node sync.cjs            应用没跑才同步；在跑就拒绝并提示先退出
//   node sync.cjs --force    明知在跑也要覆盖（不建议；覆盖后必须退出应用再打开）
//   node sync.cjs --check    只体检，不写
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execSync } = require('node:child_process');

const src = __dirname;
const dest = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-command');
const files = ['client.js', 'index.js', 'package.json', 'cordis.patch.yml', 'README.md'];

const argv = process.argv.slice(2);
const force = argv.includes('--force');
const checkOnly = argv.includes('--check');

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
    const rel = [...text.matchAll(/from '(\.[^']*)'/g)].map((m) => m[1]);
    if (rel.length) return '引用了相对模块 ' + rel.join(', ') + '（profile 不会带过去）';
  }
  return null;
}

function appRunning() {
  try {
    const out = execSync('tasklist /FI "IMAGENAME eq DeepSeek Harness.exe"', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.toLowerCase().indexOf('deepseek harness.exe') >= 0;
  } catch {
    return false;
  }
}

/* ── 1) 先看应用是否在跑：在跑就拒绝写入（这才是那次崩溃的直接触发点） ── */
const running = appRunning();
if (running && !force && !checkOnly) {
  console.error('拒绝同步：DSH 正在运行。');
  console.error('运行时覆盖 node_modules/dsh-command/client.js 会触发插件树热重载，');
  console.error('而 dsh-desktop-host 的重载有 bug（INACTIVE_EFFECT），会让应用打不开。');
  console.error('');
  console.error('  1. 完全退出 DeepSeek Harness');
  console.error('  2. node sync.cjs');
  console.error('  3. 重新打开');
  process.exit(2);
}

fs.mkdirSync(dest, { recursive: true });

let bad = 0;
let changed = 0;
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
  const sameAsDest = fs.existsSync(b) && fs.statSync(a).size === fs.statSync(b).size && sha(a) === sha(b);
  if (checkOnly) {
    console.log(`${sameAsDest ? '一致' : '待更新'} ${f.padEnd(18)} ${String(fs.statSync(a).size).padStart(7)}B  sha1=${sha(a)}`);
    continue;
  }
  if (sameAsDest) {
    console.log(`不变 ${f.padEnd(18)} ${String(fs.statSync(a).size).padStart(7)}B  sha1=${sha(a)}`);
    continue;
  }
  // 原子替换：先写临时文件再 rename，缩短「半个文件」的暴露窗口
  const tmp = b + '.tmp-' + process.pid;
  fs.copyFileSync(a, tmp);
  fs.renameSync(tmp, b);
  changed += 1;
  const same = sha(a) === sha(b) && fs.statSync(a).size === fs.statSync(b).size;
  if (!same) bad += 1;
  console.log(`${same ? 'OK  ' : 'FAIL'} ${f.padEnd(18)} ${String(fs.statSync(b).size).padStart(7)}B  sha1=${sha(b)}`);
}

if (checkOnly) {
  console.log(bad === 0 ? '\n体检通过。' : `\n有 ${bad} 个文件有问题！`);
  process.exit(bad === 0 ? 0 : 1);
}

console.log(bad === 0 ? `\n同步完成（改动 ${changed} 个），两份一致。` : `\n有 ${bad} 个文件有问题！`);
if (changed > 0) {
  console.log('client.js 变了就意味着 rev 变了：必须「完全退出应用再打开」，刷页面一定失败。');
}
if (running) {
  console.log('');
  console.log('⚠ 刚才是在 DSH 运行时强行覆盖的 —— 立刻完全退出应用再打开，别只刷新页面。');
}
process.exit(bad === 0 ? 0 : 1);
