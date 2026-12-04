// 建 GitHub Release 并上传 tgz 资产（token 不打印）
// 用法: node tools/make-release.cjs [tag] [tgz文件]
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REPO = 'Mikasa1124/dsh-command';
const tag = process.argv[2] || 'v0.2.0';
const tgz = process.argv[3] || 'dsh-command-0.2.0.tgz';

function token() {
  const out = execFileSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
  return out.split('\n').find((l) => l.startsWith('password=')).slice('password='.length).trim();
}

const body = `## dsh-command 0.2.0

DSH 的 \`Ctrl+Shift+P\` 面板：搜当前会话最近 30 轮、跑动作与斜杠命令、跳到命中的那条消息。

### 装（推荐）
DSH → 设置 → 插件 → 安装，填 \`github:Mikasa1124/dsh-command\`，然后重启 DSH。

或者下载下面的 \`dsh-command-0.2.0.tgz\`，把它的绝对路径填进安装框。

手工安装、以及**绝对不要做的四件事**（源码 zip 不是插件、仓库里的 sync/enable/restore-llm 是作者本机脚本、解压后的 \`package/\` 前缀要剥掉、不要在 DSH 运行中覆盖插件文件），都在 [INSTALL-FOR-AI.md](https://github.com/Mikasa1124/dsh-command/blob/main/INSTALL-FOR-AI.md)。

### 本版要点
- 窗口轮数可配置（5–200，默认 30），调大有变慢提示
- 跳转落地：整行压扁比对 + 翻页找旧消息 + 命中居中高亮
- 长消息不再只索引前 4000 字（实测 5.4% 的消息超长，曾整段搜不到）
- 页面结构改版时给出可定位报错（缺哪个选择器、当前行数）
- 兼容：Node ≥ 20，DSH 0.2.x
`;

(async () => {
  const H = {
    Authorization: 'Bearer ' + token(),
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'dsh-command-release',
  };

  // 1) 建（或复用）release
  let res = await fetch(`https://api.github.com/repos/${REPO}/releases`, {
    method: 'POST',
    headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag_name: tag, target_commitish: 'main', name: `dsh-command ${tag}`, body, draft: false, prerelease: false }),
  });
  let rel = await res.json();
  if (res.status === 422) {
    const existing = await (await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${tag}`, { headers: H })).json();
    rel = existing;
    console.log('release 已存在，复用:', rel.id);
  } else {
    console.log('创建 release →', res.status, rel.html_url || JSON.stringify(rel).slice(0, 200));
  }
  if (!rel || !rel.id) process.exit(1);

  // 2) 上传资产
  const file = fs.readFileSync(tgz);
  const up = await fetch(`https://uploads.github.com/repos/${REPO}/releases/${rel.id}/assets?name=${encodeURIComponent(path.basename(tgz))}`, {
    method: 'POST',
    headers: { ...H, 'Content-Type': 'application/gzip', 'Content-Length': String(file.length) },
    body: file,
  });
  const asset = await up.json();
  console.log('上传资产 →', up.status, asset.state || JSON.stringify(asset).slice(0, 200), asset.size ? asset.size + ' B' : '');
  if (asset.browser_download_url) console.log('下载地址:', asset.browser_download_url);
})();
