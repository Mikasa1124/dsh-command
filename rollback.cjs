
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

// 兜底：把 profile 里的插件回滚到一个「确认能启动」的提交。
// 用法： node rollback.cjs            → 回到默认的已知可用版本
//        node rollback.cjs <commit>   → 回到指定提交
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const os = require('node:os');

const DEFAULT_GOOD = 'ce1f77a'; // 2026-12-01 15:38 那次诊断能跑通的版本
const rev = process.argv[2] || DEFAULT_GOOD;
const target = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-command');

if (!fs.existsSync(target)) {
  console.error('✗ 找不到安装目录: ' + target);
  process.exit(1);
}

const files = ['client.js', 'index.js', 'package.json', 'cordis.patch.yml', 'README.md'];
console.log('回滚到 ' + rev + ' → ' + target);

for (const file of files) {
  let content;
  try {
    content = execSync(`git show ${rev}:${file}`, { encoding: 'utf8', maxBuffer: 1 << 24 });
  } catch (err) {
    console.error('  ✗ 读不到 ' + rev + ':' + file);
    process.exit(1);
  }
  // 备份现装版本，方便再切回来
  const current = path.join(target, file);
  if (fs.existsSync(current)) {
    fs.copyFileSync(current, current + '.before-rollback');
  }
  fs.writeFileSync(current, content);
  console.log('  ✓ ' + file.padEnd(18) + content.length + 'B');
}

// 顺手校验宿主能不能 import（用当前 node 粗验，Electron 侧已验证过同一份）
const probe = path.join(target, 'index.js');
try {
  execSync(`node -e "import('file:///${probe.replace(/\\/g, '/')}').then(()=>console.log('')).catch(e=>{console.error(e.message);process.exit(1)})"`, {
    stdio: 'inherit',
    timeout: 30000,
  });
  console.log('  ✓ 宿主模块可导入');
} catch {
  console.log('  ! 宿主导入检查没通过，回滚可能不完整');
}

console.log('');
console.log('下一步：完全退出 DSH 再打开（不要只刷新页面）。');
