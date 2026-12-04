// 0.2.2：仓库描述改成专业表述 + 中英双语，发版并清掉 0.2.1
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const REPO = 'Mikasa1124/dsh-command';
const DESCRIPTION =
  'Command palette for DeepSeek Harness — execute built-in actions, invoke slash commands, and jump to any message in the current session. · DSH 命令面板';

function token() {
  const out = execFileSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
  return out.split('\n').find((l) => l.startsWith('password=')).slice('password='.length).trim();
}

async function call(path, init = {}) {
  const res = await fetch('https://api.github.com' + path, {
    method: init.method || 'GET',
    body: init.body,
    headers: {
      Authorization: 'Bearer ' + token(),
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'dsh-command-release',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text.slice(0, 200); }
  return { status: res.status, body };
}

(async () => {
  console.log('仓库描述长度:', DESCRIPTION.length, '（GitHub 上限 350）');
  const patched = await call(`/repos/${REPO}`, { method: 'PATCH', body: JSON.stringify({ description: DESCRIPTION }) });
  console.log('PATCH 描述 →', patched.status, patched.body && patched.body.description);

  const tgz = 'dsh-command-0.2.2.tgz';
  const body = `## dsh-command 0.2.2

**Command palette for DeepSeek Harness** — execute built-in actions, invoke slash commands, and jump to any message in the current session.

**DSH 命令面板** —— 执行内置动作、调用斜杠命令，并可在当前会话中定位并跳转到任意消息。

### 安装 / Install
DSH → Settings → Plugins → Install，填 \`github:Mikasa1124/dsh-command\`，然后**完全重启 DSH**。
Or download \`${tgz}\` and paste its absolute path.

手工安装与注意事项见 [INSTALL-FOR-AI.md](https://github.com/Mikasa1124/dsh-command/blob/main/INSTALL-FOR-AI.md)。

### 本版变化
- 仓库与包描述改为专业表述的中英双语版本（此前过于口语）
- 能力划分为三条：执行内置动作 / 调用斜杠命令 / 定位跳转消息

Compatibility: Node ≥ 20, DSH 0.2.x`;

  const created = await call(`/repos/${REPO}/releases`, {
    method: 'POST',
    body: JSON.stringify({ tag_name: 'v0.2.2', target_commitish: 'main', name: 'dsh-command v0.2.2', body, draft: false, prerelease: false }),
  });
  let rel = created.body;
  if (created.status === 422) {
    rel = (await call(`/repos/${REPO}/releases/tags/v0.2.2`)).body;
    console.log('release 已存在，复用', rel && rel.id);
  } else {
    console.log('创建 v0.2.2 →', created.status, rel && rel.html_url);
  }

  if (rel && rel.id) {
    const file = fs.readFileSync(tgz);
    const up = await fetch(`https://uploads.github.com/repos/${REPO}/releases/${rel.id}/assets?name=${tgz}`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token(),
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/gzip',
        'User-Agent': 'dsh-command-release',
      },
      body: file,
    });
    const asset = await up.json();
    console.log('上传 →', up.status, asset.state || '', asset.size ? asset.size + ' B' : JSON.stringify(asset).slice(0, 120));
    if (asset.browser_download_url) console.log('下载:', asset.browser_download_url);
  }

  for (const tag of ['v0.2.1']) {
    const old = await call(`/repos/${REPO}/releases/tags/${tag}`);
    if (old.status === 200 && old.body && old.body.id) {
      console.log(`删除 ${tag} release →`, (await call(`/repos/${REPO}/releases/${old.body.id}`, { method: 'DELETE' })).status);
      console.log(`删除 ${tag} tag →`, (await call(`/repos/${REPO}/git/refs/tags/${tag}`, { method: 'DELETE' })).status);
    }
  }
})();
