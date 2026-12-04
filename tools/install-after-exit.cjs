// 由 Windows 计划任务调用：DSH 退出后自动把当前构建同步进 desktop profile。
// 为什么不在会话里直接跑：这个进程的父进程就是 DSH，关掉 DSH 它会一起被收走。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = __dirname.replace(/[\\/]tools$/, '');
const logFile = path.join(root, 'install-after-exit.log');
const MAX_WAIT_MS = 30 * 60 * 1000; // 最多等 30 分钟
const STEP_MS = 8000;

function log(line) {
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const text = `[${stamp}] ${line}\n`;
  fs.appendFileSync(logFile, text, 'utf8');
}

fs.writeFileSync(logFile, '', 'utf8');
log('start: 等待 DSH 退出（由计划任务拉起，不受 DSH 关闭影响）');

const deadline = Date.now() + MAX_WAIT_MS;
let attempt = 0;

while (Date.now() < deadline) {
  attempt += 1;
  const r = spawnSync(process.execPath, [path.join(root, 'sync.cjs')], { encoding: 'utf8', cwd: root });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  const code = r.status;

  if (code === 0) {
    log(`attempt ${attempt}: 同步成功`);
    for (const line of out.split('\n').slice(-12)) if (line.trim()) log('  ' + line.trim());
    log('DONE：去重新打开 DSH');
    process.exit(0);
  }
  if (code === 2) {
    // 还在跑，继续等
    if (attempt % 5 === 1) log(`attempt ${attempt}: DSH 仍在运行，继续等`);
  } else {
    log(`attempt ${attempt}: 同步失败 exit=${code}`);
    for (const line of out.split('\n').slice(-12)) if (line.trim()) log('  ' + line.trim());
    log('ABORT');
    process.exit(1);
  }
  const until = Date.now() + STEP_MS;
  while (Date.now() < until) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
}

log('TIMEOUT：等了 30 分钟 DSH 还没退出');
process.exit(1);
