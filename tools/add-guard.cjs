// 给本机运维脚本加护栏：非作者机器必须显式放行，否则拒绝执行。
// 这些脚本直接改 ~/.dsh/profiles/desktop，别人照着 README 跑过来会覆盖自己的配置。
const fs = require('node:fs');

const GUARD = `
// —— 作者本机运维脚本护栏 ——
{
  const user = String(process.env.USERNAME || process.env.USER || '').toLowerCase();
  if (user !== 'lai.zx' && process.env.DSH_COMMAND_LOCAL_OK !== '1') {
    console.error(
      '这是 dsh-command 作者本机专用的运维脚本，会直接改写 ~/.dsh/profiles/desktop。\\n' +
        '别人的机器上请改用 DSH 设置 → 插件 → 安装（见 INSTALL-FOR-AI.md）。\\n' +
        '确实要执行请设置环境变量 DSH_COMMAND_LOCAL_OK=1。'
    );
    process.exit(3);
  }
}
`;

const files = ['sync.cjs', 'enable.cjs', 'restore-llm.cjs', 'set-default-model.cjs', 'rollback.cjs', 'install-when-closed.mjs'];
for (const f of files) {
  if (!fs.existsSync(f)) { console.log('  跳过（不存在）: ' + f); continue; }
  let t = fs.readFileSync(f, 'utf8');
  if (t.includes('作者本机运维脚本护栏')) { console.log('  已有护栏: ' + f); continue; }
  // 插到 shebang 之后、其余内容之前
  if (t.startsWith('#!')) {
    const nl = t.indexOf('\n');
    t = t.slice(0, nl + 1) + GUARD + t.slice(nl + 1);
  } else {
    t = GUARD + '\n' + t;
  }
  fs.writeFileSync(f, t);
  console.log('  已加护栏: ' + f);
}
