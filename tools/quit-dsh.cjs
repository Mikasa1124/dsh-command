// 让 DSH 真正退出：先温和关闭（等价点窗口 X），进程还在就强制结束。
// 为什么要脚本干：窗口关闭不等于进程退出（Electron 主进程会留着），
// 而 sync.cjs 拒绝在运行中覆盖插件文件（会触发插件树热重载的 INACTIVE_EFFECT 崩溃）。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = __dirname.replace(/[\\/]tools$/, '');
const logFile = path.join(root, 'quit-dsh.log');
const IMAGE = 'DeepSeek Harness.exe';

function log(line) {
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  fs.appendFileSync(logFile, `[${stamp}] ${line}\n`, 'utf8');
}

function sleepSync(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
}

function running() {
  const r = spawnSync('tasklist', ['/FI', `IMAGENAME eq ${IMAGE}`], { encoding: 'utf8' });
  return String(r.stdout || '').toLowerCase().includes(IMAGE.toLowerCase());
}

log('start：10 秒后温和关闭 DSH');
sleepSync(10000);

log('taskkill（温和）');
spawnSync('taskkill', ['/IM', IMAGE], { encoding: 'utf8' });
sleepSync(8000);

if (running()) {
  log('还在运行 → taskkill /F /T（强制）');
  spawnSync('taskkill', ['/IM', IMAGE, '/F', '/T'], { encoding: 'utf8' });
  sleepSync(4000);
}

log(running() ? '结束：仍然检测到进程' : '结束：DSH 已完全退出，等同步任务接手');
