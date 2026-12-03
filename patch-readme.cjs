const fs = require('fs');
const mark = '## 开发自检';
const t = fs.readFileSync('README.md', 'utf8');
if (!t.includes(mark)) throw new Error('找不到锚点');
if (t.includes('## 能调什么')) { console.log('已存在，跳过'); process.exit(0); }
const lines = [
  '## 能调什么',
  '',
  '窗口轮数默认 **30**，可改（5–200）。在 profile 的 `cordis.patch.yml` 里给插件加 `config`：',
  '',
  '```yaml',
  '- insert:',
  '    - id: dsh-command',
  "      name: 'dsh-command'",
  '      config:',
  '        recentTurns: 60',
  '```',
  '',
  '> **轮数越大越慢。** 窗口按轮数扩宽，跳转时还要多翻几次「加载更早」，落地更慢。',
  '> 超过 60 轮，两处「没有匹配」提示后面会直接说明「已设 N 轮，轮数越大跳转越慢」。',
  '> 实测本会话 30 轮 = 464 条消息；200 轮会宽到近 3000 条。',
  '',
  '配置只在**启动时**读一次（热改容易让宿主和客户端两头不同步），改完重启 DSH。',
  '',
  '',
].join('\n');
fs.writeFileSync('README.md', t.replace(mark, lines + mark));
console.log('README 已插入「能调什么」');
