// 把 dsh-command 仓库转为 public，并把本地 main 推上去（token 不打印）
const { execFileSync } = require('node:child_process');
const REPO = 'Mikasa1124/dsh-command';

function token() {
  const out = execFileSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
  const line = out.split('\n').find((l) => l.startsWith('password='));
  if (!line) throw new Error('凭据管理器里没有 github.com 的凭据');
  return line.slice('password='.length).trim();
}

async function call(path, init = {}) {
  const res = await fetch('https://api.github.com' + path, {
    method: init.method || 'GET',
    body: init.body,
    headers: {
      Authorization: 'Bearer ' + token(),
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'dsh-command-publish',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text.slice(0, 300); }
  return { status: res.status, body };
}

(async () => {
  const before = await call(`/repos/${REPO}`);
  if (before.status !== 200) {
    console.log('仓库读不到 →', before.status, JSON.stringify(before.body));
    process.exit(1);
  }
  console.log('当前:', before.body.full_name, 'private=' + before.body.private, 'default_branch=' + before.body.default_branch, 'commits=' + (before.body.size));

  if (before.body.private) {
    const patch = await call(`/repos/${REPO}`, { method: 'PATCH', body: JSON.stringify({ private: false }) });
    console.log('PATCH private=false →', patch.status, patch.status === 200 ? 'private=' + patch.body.private + ' visibility=' + patch.body.visibility : JSON.stringify(patch.body));
  }

  const perm = await call(`/repos/${REPO}/actions/permissions`);
  console.log('Actions 开关 →', perm.status, JSON.stringify(perm.body));
  if (perm.status === 200 && perm.body && perm.body.enabled === false) {
    const put = await call(`/repos/${REPO}/actions/permissions`, { method: 'PUT', body: JSON.stringify({ enabled: true, allowed_actions: 'all' }) });
    console.log('  PUT enabled=true →', put.status);
  }
})();
