# dsh-command

DeepSeek Harness 的 **Ctrl+Shift+P 命令面板**：一个输入框，把会话、内置动作、斜杠命令全搜出来，↑↓ 选、Enter 执行。

默认热键是 **Ctrl+Shift+P**——平台自己占着 `Ctrl+K`（侧栏的「搜索会话名称」），那个抢不过来也不该抢。

平台自带的东西各有各的边界——输入框里的 `/` 菜单只能搜命令、而且得先聚焦输入框；`Mod+/` 是一张只读的快捷键表。`dsh-command` 补的是那块空白：**任何位置**按 `Ctrl+Shift+P`，一个列表里什么都有，选中即执行。

```
Ctrl+Shift+P  ────────────────────────────────────────────
  mig                                       12 个会话
  ─────────────────────────────────────────────────
  命令  /plan              计划模式
  动作  压缩上下文          插入 /compact
  会话  桌宠凹坑那次对话     C:\...\default-workspace · 3 小时前
  会话  migrate 脚本报错排查  C:\...\gymmanagement · 昨天
  ─────────────────────────────────────────────────
  Ctrl+Shift+P 开合   ↑↓ 选择   Enter 执行   Ctrl+Enter 导出会话
```

## 能做什么

| 类别 | 内容 |
|---|---|
| 会话 | 直接扫 `~/.dsh/sessions`，标题取该会话里第一条「像人话」的用户消息 |
| 动作 | 压缩上下文 / 清空上下文 / 切换模型 / 权限设置 / 聚焦输入框 / 复制页面地址 / 复制工作区路径 / 刷新会话 / 写诊断 |
| 命令 | `/plan`、`/goal`、`/export`、`/file` |

- **Enter** 执行；会话行的 Enter 是复制会话 ID，**Ctrl+Enter** 直接导出成 Markdown 下载
- **Esc** 关闭，**↑↓ / Tab** 选择，鼠标悬停也会跟着高亮
- 匹配规则：完全相等 > 前缀 > 子串 > 子序列；中文走子串，英文走子序列（`cmpct` → `compact`）
- 拼音：内置动作自带手写别名（`yssw` → 压缩上下文），会话标题按中文子串匹配（不做拼音，见下）

## 装法

```bash
# 1) 让 profile 认得这个包
#    ~/.dsh/profiles/desktop/package.json：
#      dependencies.dsh-command = "file:<这个仓库的绝对路径>"
#      dsh.profile.bundles 里加上 "dsh-command"
# 2) 把构建产物同步进 profile
node sync.cjs
# 3) 重启 DSH（宿主半边要重新加载），页面里按 Ctrl+Shift+P
```

## 开发

```bash
node build.cjs     # core.js 内联进 client.template.js → client.js（<50ms，无打包器）
node selftest.mjs  # 31 项断言：匹配排序 + 产物契约钉子
node sync.cjs      # 同步到 profile 并校验哈希
node probe-sessions.mjs  # 离线验证：真实会话能不能读出标题
```

零依赖、纯 JavaScript：宿主半边只用 `node:` 内置模块，客户端半边只 `require('react')`。

```
core.js             纯匹配/排序函数（构建时内联，离线可测）
client.template.js  面板 UI（React h()，无 JSX）
client.js           构建产物，平台直接加载
index.js            宿主：会话列表 / Markdown 导出 / 诊断日志三条只读路由
```

## 已知边界

- **选中会话是复制 ID，不是跳转过去。** 平台没有对第三方插件公开「打开某个会话」的客户端 API，硬猜内部服务名会在升级时就断。等平台开放，或者确认 `ctx.sessions` 的稳定用法后再接。
- **拼音只覆盖内置动作。** 全量拼音需要一张几万字的映射表，会把这个插件从 22 KB 撑到几百 KB；会话标题改为中文子串匹配更划算。
- **标题靠启发式。** 会话日志没有公开的事件结构文档，所以标题提取是宽松匹配，并跳过 `<system-reminder>`、注入的运行时上下文、`@附件` 这类开头的消息；极端情况下会退回最长的一条文本。
- **导出是全量解压。** 7 MB 的会话导出约 1.5 M 字符的 Markdown，只在手动触发时发生，不参与面板打开。
- 宿主半边与客户端半边都只读本地文件，不发任何对外请求。

## License

MIT
