// topics 必须走 /topics 接口（PATCH /repos 会静默忽略）；顺手发 0.2.1 并清掉 0.2.0
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const REPO = 'Mikasa1124/dsh-command';
const TOPICS = ['dsh', 'dsh-plugin', 'deepseek-harness', 'command-palette', 'slash-commands', 'chat-search'];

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
  const t = await call(`/repos/${REPO}/topics`, { method: 'PUT', body: JSON.stringify({ names: TOPICS }) });
  console.log('PUT topics →', t.status, JSON.stringify(t.body && t.body.names));

  // 0.2.1 的包内描述才是新的，发出来
  const tgz = 'dsh-command-0.2.1.tgz';
  const body = `## dsh-command 0.2.1

DSH 的**命令面板**：\`Ctrl+Shift+P\` 一个框，跑动作、直通斜杠命令，并能搜当前会话跳到那句话。

### 装
DSH → 设置 → 插件 → 安装，填 \`github:Mikasa1124/dsh-command\`，然后**完全重启 DSH**。
或下载下面的 \`${tgz}\`，把绝对路径填进安装框。

手工安装与四件绝对不要做的事见 [INSTALL-FOR-AI.md](https://github.com/Mikasa1124/dsh-command/blob/main/INSTALL-FOR-AI.md)。

### 本版变化
- **对外文案纠正**：之前把插件介绍写成「搜索最近 30 轮聊天记录」，看不出它其实是命令面板。
  现在描述与 README 都以「跑动作 / 直通斜杠命令」为主，搜索跳转降为其中一项能力。
- 窗口轮数可配置（5–200，默认 30），调大有变慢提示
- 长消息不再只索引前 4000 字（曾导致整段搜不到）
- 页面结构改版时给出可定位报错（缺哪个选择器、当前行数）

兼容：Node ≥ 20，DSH 0.2.x`;

  const created = await call(`/repos/${REPO}/releases`, {
    method: 'POST',
    body: JSON.stringify({ tag_name: 'v0.2.1', target_commitish: 'main', name: 'dsh-command v0.2.1', body, draft: false, prerelease: false }),
  });
  let rel = created.body;
  if (created.status === 422) {
    rel = (await call(`/repos/${REPO}/releases/tags/v0.2.1`)).body;
    console.log('release 已存在，复用', rel && rel.id);
  } else {
    console.log('创建 v0.2.1 →', created.status, rel && rel.html_url);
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
    console.log('上传资产 →', up.status, asset.state || '', asset.size ? asset.size + ' B' : JSON.stringify(asset).slice(0, 120));
    if (asset.browser_download_url) console.log('下载:', asset.browser_download_url);
  }

  // 清掉 0.2.0：它的包内描述是旧的，留着会让人下错
  const old = await call(`/repos/${REPO}/releases/tags/v0.2.0`);
  if (old.status === 200 && old.body && old.body.id) {
    const del = await call(`/repos/${REPO}/releases/${old.body.id}`, { method: 'DELETE' });
    console.log('删除 v0.2.0 release →', del.status);
    const delTag = await call(`/repos/${REPO}/git/refs/tags/v0.2.0`, { method: 'DELETE' });
    console.log('删除 v0.2.0 tag →', delTag.status);
  } else {
    console.log('v0.2.0 release 不存在，跳过');
  }
})();
