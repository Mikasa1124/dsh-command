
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

// 把「已安装但没启用」的插件重新加回 dsh.profile.bundles。
//
// 背景：DSH 的插件树只从 profile 的 dsh.profile.bundles 组装（dsh-app-boot/lib/index.js）。
// 恢复流程 sanitizeProfile 会把这个列表重置成官方两个包，第三方插件就被摘掉了——
// 文件、依赖都还在，只是不再加载。这个脚本按 DSH 自己的安装规则复原：
// 「凡是依赖里有、且 package.json 声明了 dsh.bundle.patch 的，就该在 bundles 里」。
//
// 用法：
//   node enable.cjs --check     只看会怎么改
//   node enable.cjs             应用（应用在跑会拒绝）
//   node enable.cjs --force     明知在跑也要改（改完立刻整机重启）
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execSync } = require('node:child_process');

const argv = process.argv.slice(2);
const checkOnly = argv.includes('--check');
const force = argv.includes('--force');

const prof = path.join(os.homedir(), '.dsh', 'profiles', 'desktop');
const manifestPath = path.join(prof, 'package.json');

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

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const bundles = [...((manifest.dsh && manifest.dsh.profile && manifest.dsh.profile.bundles) || [])];
const deps = Object.keys(manifest.dependencies || {});

/** 读依赖自己的 package.json，判断它是不是一个可启用的 bundle。 */
function bundleInfo(name) {
  const dir = path.join(prof, 'node_modules', name);
  const pj = path.join(dir, 'package.json');
  if (!fs.existsSync(pj)) return { installed: false, patch: null };
  try {
    const p = JSON.parse(fs.readFileSync(pj, 'utf8'));
    const patch = p.dsh && p.dsh.bundle && p.dsh.bundle.patch;
    const files = [];
    for (const f of [].concat(patch || [])) {
      const abs = path.join(dir, f);
      files.push({ file: f, exists: fs.existsSync(abs) });
    }
    return { installed: true, patch: patch || null, files, version: p.version };
  } catch (err) {
    return { installed: true, patch: null, error: err.message };
  }
}

console.log('profile: ' + prof + '\n');
console.log('当前 bundles: ' + JSON.stringify(bundles) + '\n');
console.log('依赖里声明的包：');
const missing = [];
for (const name of deps) {
  const info = bundleInfo(name);
  const enabled = bundles.includes(name);
  let verdict;
  if (!info.installed) verdict = '没装（node_modules 里没有）';
  else if (!info.patch) verdict = '不是 bundle（没声明 dsh.bundle.patch）';
  else if (info.files.some((f) => !f.exists)) verdict = '声明了 patch 但文件缺失';
  else verdict = enabled ? '已启用' : '应启用但被摘掉了';
  console.log('  ' + name.padEnd(18) + String(info.version || '').padEnd(9) + verdict);
  if (info.installed && info.patch && info.files.every((f) => f.exists) && !enabled) missing.push(name);
}

if (missing.length === 0) {
  console.log('\n没有需要复原的插件。');
  process.exit(0);
}

const desired = [...bundles, ...missing];
console.log('\n将要写回 bundles: ' + JSON.stringify(desired));

if (checkOnly) {
  console.log('\n(--check 模式，未写文件)');
  process.exit(0);
}

const running = appRunning();
if (running && !force) {
  console.error('\n拒绝写入：DSH 正在运行。');
  console.error('改 profile 的 package.json 也会触发插件树重载，而 dsh-desktop-host 的重载有 bug');
  console.error('（INACTIVE_EFFECT，会让应用打不开）。请先完全退出 DeepSeek Harness 再运行。');
  process.exit(2);
}

const backup = manifestPath + '.bak-enable-' + Date.now();
fs.copyFileSync(manifestPath, backup);
manifest.dsh = manifest.dsh || {};
manifest.dsh.profile = manifest.dsh.profile || {};
manifest.dsh.profile.bundles = desired;
const tmp = manifestPath + '.tmp-' + process.pid;
fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2) + '\n');
fs.renameSync(tmp, manifestPath);

console.log('\n已写回。备份: ' + path.basename(backup));
console.log('现在完全退出 DeepSeek Harness 再打开，插件才会重新加载。');
if (running) console.log('\n⚠ 刚才是在运行中改的，立刻整机重启，别只刷页面。');
