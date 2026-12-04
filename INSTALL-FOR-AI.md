# 交给 AI 安装 dsh-command（照这个做）

给 DSH 加一个 `Ctrl+Shift+P` 面板：搜当前会话最近 30 轮、跑动作和斜杠命令、跳到命中的那条消息。

目标机器要求：**DSH 0.2.x**、**Node ≥ 20**。

---

## 方案 A：让 DSH 自己装（推荐，最不容易错）

在 DSH 里：**设置 → 插件 → 安装**，粘下其中一条，然后**重启 DSH**：

| 粘什么 | 说明 |
|---|---|
| `github:Mikasa1124/dsh-command` | 直接从 GitHub 装，不需要 npm |
| `/绝对/路径/dsh-command-0.2.0.tgz` | 用 Release 里下载的包 |
| `https://github.com/Mikasa1124/dsh-command/releases/download/v0.2.0/dsh-command-0.2.0.tgz` | 同上，走 URL |

这条路 DSH 会自己完成三件事：装进 profile 的 `node_modules`、写进 `dsh.profile.bundles`、应用 `cordis.patch.yml`。**装完必须重启 DSH**，只刷页面不生效。

---

## 方案 B：手工安装（只有在 A 走不通时）

设 profile 目录 `P = ~/.dsh/profiles/desktop`（Windows 是 `C:\Users\<你>\.dsh\profiles\desktop`）。

1. 解压 tgz，**注意里面有 `package/` 前缀**，复制时要剥掉：

   ```
   P/node_modules/dsh-command/
     client.js
     index.js
     package.json
     cordis.patch.yml
   ```

   ⚠️ 不要把解压出来的 `package` 目录整个丢进 `node_modules`——那样插件名会变成 `package`，永远不会被加载。

2. 改 `P/package.json`，**两处都要**（只拷文件不写 bundles 等于没装）：

   ```json
   {
     "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-command"] } },
     "dependencies": { "dsh-command": "file:/绝对/路径/dsh-command" }
   }
   ```

3. 重启 DSH（整机退出再开，不是刷新页面）。

---

## 绝对不要做的事

这些文件在仓库里**是作者本机运维脚本**，它们直接改 `~/.dsh/profiles/desktop`，在他自己机器上跑没问题，在你机器上跑会覆盖你的插件列表甚至 provider 配置：

```
sync.cjs        ← 会把文件同步进 profile，且 DSH 运行中覆盖插件文件会让宿主崩溃
enable.cjs      ← 会重写 profile 的 bundles 列表
restore-llm.cjs ← 会重写 profile 的 cordis.patch.yml（你的模型 provider 配置在里面）
install-when-closed.mjs
set-default-model.cjs
```

**也不要**下载仓库的 `Source code (zip)` 当插件用——那是开发树（含模板、探针、上述脚本），不是发布物。要包就下 Release 里的 `.tgz`。

**也不要**在 DSH 运行中覆盖 `node_modules/dsh-command/` 里的文件：插件文件被监视，一改会触发内置的插件树热重载，而该路径有 bug（`CordisError: cannot create effect on inactive context`），会直接把宿主进程弄死，之后每次启动都卡在 `desktop welcome: Web authentication failed`。

---

## 装完怎么验证

1. 重启后按 **`Ctrl+Shift+P`**，面板应该出现
2. 输入一个你最近说过的词 → 有命中
3. 回车 → 页面滚到那条消息，并画一个黄框 + 「第 N 条」标签
4. 面板里输入 `诊断跳转` 回车 → toast 显示行数；输入 `诊断滚动` → 显示候选滚动容器

失败时先看日志最后几行：

```
~/.dsh/dsh-command-diag.log
```

- 没有任何 `host-apply` / `host-routes-ready` → 宿主半边没加载 → 回到方案 B 第 2 步检查 `bundles`
- 有 `inject` / `mounted` 没有 `rendered` → 客户端半边没挂上
- 有 `jump-miss` 且 `reason=no-scroller`，带 `dom` 字段 → DSH 页面结构变了，日志里写明缺哪个选择器，直接贴到 issue

诊断日志会一直追加，超过 1 MB 自动轮转成 `dsh-command-diag.log.1`；不想要可以随时删，插件会自己重建。
