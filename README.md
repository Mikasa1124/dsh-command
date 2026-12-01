# dsh-command

DeepSeek Harness 的 **Ctrl+Shift+P 命令面板**：一个框，搜当前会话的原文、跑内置动作和斜杠命令，↑↓ 选、Enter 执行。

只管三件事：**在本会话里找到那句话并跳过去**、**把常用操作变成一句话**、**不用背斜杠命令**。

```
Ctrl+Shift+P  ────────────────────────────────────────────
  mig                                    本会话命中 3
  ─────────────────────────────────────────────────
  原文  …把会话、内置动作、斜杠命令全搜出来，↑↓ 选、Enter 执行…
        你 · 本会话
  命令  /plan              计划模式
  动作  压缩上下文          插入 /compact
  动作  复制工作区路径      C:\Users\...\default-workspace
  ─────────────────────────────────────────────────
  Ctrl+Shift+P 开合   ↑↓ 选择   Enter 执行   Ctrl+Enter 导出本会话
```

默认热键 **Ctrl+Shift+P**——`Ctrl+K` 是平台的会话搜索，不为它抢键。

## 三件本事

### 1. 搜本会话的原文，命中直接跳

敲 ≥2 个字，在当前会话的对话里找那句话：

```
  原文  …一个输入框，把会话、内置动作、斜杠命令全搜出来，↑↓ 选…
        你 · 本会话
```

回车 → `scrollIntoView` 滚到那句话 + 闪 2.4 秒黄底。纯 DOM 搜索：拿着命中的文本节点直接跳，不请求宿主、不需要会话 ID、零延迟。

**只搜当前会话是有意的。** 跨会话检索试过——能搜出来，但平台没对第三方插件开放"打开某个会话"的接口，命中点不进去，纯属噪音。所以那套 40 MB 的消息索引整个删掉了，插件因此从 19 KB 回到 11 KB，启动时也不扫盘。

代价：只搜**已经渲染出来的**内容。平台若对超长会话做虚拟滚动，滚出视野的消息搜不到。要全量得等平台开放会话跳转。

### 2. 动作：一次回车干一件事

| 条目 | 行为 |
|---|---|
| 压缩上下文 | 往输入框插入 `/compact` |
| 清空上下文 | 插入 `/clear` |
| 切换模型 | 插入 `/model` |
| 权限设置 | 插入 `/permission` |
| 聚焦输入框 | 光标放回对话框 |
| 复制页面地址 | 当前页面 URL |
| 复制工作区路径 | 当前会话的工作目录 |
| 写一条诊断 | 状态写进 `~/.dsh/dsh-command-diag.log` |

插文本走的是受控组件的路子：`textarea` 用原生 `value` setter + 派发 `input`，`contenteditable` 用 `execCommand('insertText')`。直接改 `el.value` React 那边不认。

**Ctrl+Enter** 直接把本会话导成 Markdown 下载（7 MB 的会话实测导出 1.5 M 字符）。

### 3. 命令：不用背斜杠命令

`/plan`、`/goal`、`/export`、`/file` —— 选中即插入。

## 匹配规则

- 优先级：完全相等 > 前缀 > 子串 > 子序列
- 中文走子串，英文走子序列：`cmpct` 能命中 `compact`
- 大小写无关
- 内置动作带手写拼音别名：`yssw` → 压缩上下文、`qksw` → 清空上下文、`qhmx` → 切换模型
- 空查询按 命令 > 动作 排序；同分保持原始顺序（稳定排序）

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
node build.cjs           # core.js 内联进 client.template.js → client.js（<50ms，无打包器）
node selftest.mjs        # 40 项断言：匹配排序 + 产物契约钉子
node sync.cjs            # 同步到 profile 并校验哈希
node probe-host.mjs      # 体检：装好的宿主能不能 import（热键没反应先跑这个）
node probe-sessions.mjs  # 离线验证：真实会话能不能读出标题
```

零依赖、纯 JavaScript：宿主半边只用 `node:` 内置模块，客户端半边只 `require('react')`。

```
core.js             纯匹配/排序函数（构建时内联，离线可测）
client.template.js  面板 UI（React h()，无 JSX）
client.js           构建产物，平台直接加载
index.js            宿主：会话列表 / Markdown 导出 / 诊断日志三条只读路由（单文件）
```

宿主仍然读会话目录，但只为两件事：`Ctrl+Enter` 导出用的是**最近写入的那个会话**（也就是你正在聊的），`复制工作区路径` 取它的 project。会话列表本身**不出现在面板里**。

## 已知边界

- **原文只搜已渲染的内容。** 长会话若被虚拟滚动，视野外的消息搜不到；跨会话搜索因无法跳转已被移除。
- **「当前会话」= 最近写入的会话文件。** 打开一个旧会话却没发消息时，复制路径/导出可能指向你上次聊的那个。点一下就发消息的话不受影响。
- **拼音只覆盖内置动作。** 全量拼音要几万字映射表，会把这个插件撑到几百 KB。
- **标题靠启发式。** 会话日志没有公开的事件结构文档，标题提取是宽松匹配，并跳过 `<system-reminder>`、注入的运行时上下文、`@附件` 这类开头。
- 宿主与客户端都只读本地文件，不发任何对外请求。

## 踩过的坑（给后来者）

| 坑 | 症状 | 结论 |
|---|---|---|
| `shell.overlay` 槽位是别的插件声明的 | `slot "shell.overlay" is not declared` | 必须先 `ctx.slots.inject(name, cb)` 再 `register` |
| 宿主 `import './core.js'` | 整个宿主加载失败、热键毫无反应 | profile 只装固定几个文件，宿主必须单文件；`sync.cjs` 会拦 |
| `Ctrl+K` 被平台占用 | 按下去只弹侧栏搜索 | 换 `Ctrl+Shift+P` |
| 单帧 zstd 解压只得 245 字节 | 长会话内容读不出来 | 必须按 magic 切帧逐帧解 |

## License

MIT
