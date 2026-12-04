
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

// 用法：先运行本脚本，再去关掉 DSH。
// 脚本会一直等到 DSH 退出，然后自动执行 sync.cjs 把新构建装进 profile，装完提示重开。
// 为什么必须这么绕：覆盖 profile 里的插件文件会触发插件树热重载，而 dsh-desktop-host
// 的重载路径有 bug（在已销毁的 context 上 ctx.plugin()）→ INACTIVE_EFFECT → 应用打不开。
// 所以 sync.cjs 检测到应用在跑就以退出码 2 拒绝，这里替它等。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const sync = path.join(dir, 'sync.cjs');
if (!existsSync(sync)) {
  console.error('找不到 sync.cjs，确认本脚本和它在同一目录');
  process.exit(1);
}

const DEADLINE = Date.now() + 20 * 60 * 1000;
let tries = 0;

console.log('等 DSH 退出中……（现在去关掉 DSH，这个窗口别关）');

for (;;) {
  tries += 1;
  // stdio: inherit —— 不抓子进程输出，避免受限环境的管道限制，进度也直接可见
  const r = spawnSync(process.execPath, [sync], { cwd: dir, stdio: 'inherit' });

  if (r.status === 0) {
    console.log('\n=== 装好了 ===');
    console.log('现在重新打开 DSH，然后：');
    console.log('  Ctrl+Shift+P → 搜一句几轮前说过的话 → Enter');
    console.log('  预期：直接落到那一行，日志里出现 via:"ordinal-tail" 且带 idx 字段');
    process.exit(0);
  }
  if (r.status !== 2) {
    console.error('\n同步失败（退出码 ' + r.status + '），先别重开 DSH，把上面的报错发我。');
    process.exit(r.status || 1);
  }
  if (Date.now() > DEADLINE) {
    console.error('\n等了 20 分钟仍检测到 DSH 在运行，放弃。关掉 DSH 后重新运行本脚本。');
    process.exit(3);
  }
  await new Promise((res) => setTimeout(res, 2000));
  if (tries % 5 === 0) console.log('  仍在等……（第 ' + tries + ' 次检测：应用还在运行）');
}
