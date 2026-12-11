// 读 dsh-client-connection 的 cookie 签名实现，看能不能自己签发一个合法 cookie（用于 CDP 自动化测试）
const fs = require('node:fs');

const p = 'D:/dsh/resources/app/dsh/node_modules/@deepseek-ai/dsh-client-connection/lib/index.js';
const s = fs.readFileSync(p, 'utf8');

function show(label, needle, before, after) {
  const i = s.indexOf(needle);
  console.log('=== ' + label + (i < 0 ? '  ✗未找到' : ''));
  if (i >= 0) console.log(s.slice(Math.max(0, i - (before || 0)), i + (after || 600)));
}

show('signature', 'function signature', 0, 400);
show('根路径签发', 'url.pathname === "/"', 400, 1000);
show('credentialKey 定义', 'credentialKey = ', 200, 400);
show('AUTH_STORE / 读取记录', 'browser-session', 200, 500);
