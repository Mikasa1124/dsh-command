// 从「解压出来的包」里跑，不碰工作区源码：
//   ① 宿主半边：import + apply(假 ctx) + 真跑一次搜索
//   ② 客户端半边：交给 probe-load.cjs 在假浏览器里跑注册/factory/apply
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(process.env.TEMP, 'dsh-command-cleanroom', 'package');
if (!fs.existsSync(root)) throw new Error('先解包到 ' + root);

(async () => {
  console.log('包目录:', root);
  const mod = await import('file:///' + path.join(root, 'index.js').replace(/\\/g, '/'));
  console.log('  export apply:', typeof mod.apply);
  console.log('  export inject:', JSON.stringify(mod.inject));
  console.log('  有 Config schema:', 'Config' in mod ? '是' : '否（手动读 config，不依赖 schemastery）');

  // 假 ctx：只需要 connection.fetch.register
  const routes = [];
  const ctx = { connection: { fetch: { register: (def) => routes.push(def) } } };
  mod.apply(ctx, { recentTurns: 60 });
  console.log('  注册路由:', routes.map((r) => r.path + ' [' + (r.methods || []).join(',') + ']').join(' / '));

  // 真跑一次搜索：验证 60 轮配置从 config 生效
  const { __test } = mod;
  const sessions = __test.listSessions();
  if (!sessions.length) { console.log('  没有会话文件，跳过搜索实测'); return; }
  const sid = sessions[0].id || sessions[0].sessionId;
  let r = null;
  for (let i = 0; i < 10; i += 1) {
    r = __test.searchSession(sid, '的', 3, 32 * 1024 * 1024);
    if (r.done) break;
  }
  console.log('  搜索实测: indexed=' + r.indexed + ' done=' + r.done + ' recentTurns=' + r.recentTurns + ' turnCount=' + r.turnCount);
  console.log('  轮数配置生效: ' + (r.recentTurns === 60 ? '是 ✓（config 传入 60）' : '否 ✗ 读到 ' + r.recentTurns));

  // 客户端半边：用工作区的假浏览器探针跑「包里的」client.js
  const probe = path.join(__dirname, '..', 'probe-load.cjs');
  const clientPath = path.join(root, 'client.js');
  const out = execFileSync(process.execPath, [probe, clientPath], { encoding: 'utf8' });
  console.log('  客户端探针输出:');
  console.log(out.split('\n').filter(Boolean).slice(-6).map((l) => '    ' + l).join('\n'));
})().catch((e) => { console.error('失败:', e.message); process.exit(1); });
