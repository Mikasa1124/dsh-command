// 由 Windows 计划任务**每分钟**调用：DSH 一退出就同步进 profile，成功后自删任务。
//
// 为什么不是「等一次」：上一版只在关闭瞬间那 8 秒窗口里试一次，
// 实测用户关掉 DSH 后 10 秒就重开，正好错过，装了个旧版本还以为装了。
// 现在每个周期内部再以 2 秒间隔重试 90 秒，任何持续 2 秒以上的空窗都能抓到。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = __dirname.replace(/[\\/]tools$/, '');
const logFile = path.join(root, 'install-after-exit.log');
const lockFile = path.join(root, '.install.lock');
const TASK = 'dsh-command-install';
const WINDOW_MS = 90 * 1000;
const STEP_MS = 2000;

// 计划任务每分钟拉起一次，而每轮要守 90 秒：没有锁就会同时跑两三个循环。
// 写文件本身是 tmp+rename 原子的，但重复扫描纯属浪费，也把日志搅乱。
try {
  const st = fs.statSync(lockFile);
  if (Date.now() - st.mtimeMs < 3 * 60 * 1000) process.exit(0); // 上一轮还在守，直接退出
  fs.unlinkSync(lockFile);
} catch { /* 没有锁文件，正常 */ }
try {
  fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx' });
} catch {
  process.exit(0); // 抢锁失败＝别的实例正在守
}
process.on('exit', () => {
  try { fs.unlinkSync(lockFile); } catch { /* ignore */ }
});

function log(line) {
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  fs.appendFileSync(logFile, `[${stamp}] ${line}\n`, 'utf8');
}

function sleepSync(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
}

const deadline = Date.now() + WINDOW_MS;
let attempt = 0;
let lastNote = '';

while (Date.now() < deadline) {
  attempt += 1;
  const r = spawnSync(process.execPath, [path.join(root, 'sync.cjs')], { encoding: 'utf8', cwd: root });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  const code = r.status;

  if (code === 0) {
    log(`同步成功（本轮第 ${attempt} 次尝试）`);
    for (const line of out.split('\n').slice(-14)) if (line.trim()) log('  ' + line.trim());
    log('DONE：新构建已进 profile，去重开 DSH');
    // 装好了就别再每分钟折腾：把计划任务自己删掉
    const del = spawnSync('schtasks', ['/Delete', '/TN', TASK, '/F'], { encoding: 'utf8' });
    log('已删除计划任务 ' + TASK + '（exit=' + del.status + '）');
    process.exit(0);
  }
  if (code !== 2) {
    log(`同步失败 exit=${code}`);
    for (const line of out.split('\n').slice(-10)) if (line.trim()) log('  ' + line.trim());
    process.exit(1);
  }
  lastNote = 'DSH 仍在运行';
  sleepSync(STEP_MS);
}

log(`本轮 ${attempt} 次尝试都遇到 DSH 在运行，等下一分钟（任务每 60 秒跑一次）`);
process.exit(0);
