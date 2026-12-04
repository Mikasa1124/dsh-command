# dsh-command

[English](./README.en.md) | 中文

[![test](https://github.com/Mikasa1124/dsh-command/actions/workflows/test.yml/badge.svg)](https://github.com/Mikasa1124/dsh-command/actions/workflows/test.yml)

DeepSeek Harness 的**命令面板**。按 `Ctrl+Shift+P` 弹一个框，一个入口搞定三件事：

1. **跑动作**：压缩上下文、切模型、复制工作区路径、重载前端……不用去翻菜单
2. **直通斜杠命令**：`/plan`、`/goal`、`/export` 直接打，不用背
3. **跳到会话里那句话**：搜当前会话最近 30 轮原文，回车滚过去并高亮（这一项是附加能力，不是全部）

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

**动作和命令不需要你记名字**：不输入任何字时，常用动作按使用频率自动排在前面；输入 `>` 只看动作和命令，输入 `#` 只搜原文。

默认热键 **Ctrl+Shift+P**——`Ctrl+K` 是平台的会话搜索，不为它抢键。

## 查找的三种姿势

| 输入 | 结果 |
|---|---|
| `插件` | 原文命中 + 动作 + 命令，全都在 |
| `>压缩` | 只找动作和命令（不想被原文命中挤开时用） |
| `#插件` | 只找本会话原文 |

### 搜的是最近 30 轮，不是屏幕上那一段

页面只渲染了当前视口附近的消息，所以搜索**问宿主**：宿主读 `~/.dsh/sessions/<会话>/session.v4.jsonl.zstd`，解压出会话尾部并建窗口索引。

- **窗口按「你的提问」算，不按消息条数**：从最后一条真实 `user` 消息往回数 30 条，它们之后的全部内容就是搜索范围
- 实测同一个会话：存储记录 **2787 条**（user 356 + assistant 2431），其中真实提问只有 **200 轮**；**每轮最少 1 条、中位 8 条、平均 13.9 条、最多 73 条**——我回一次话，中间每次工具调用都会单独存成一条 assistant 记录
- 所以界面上按**轮**显示（`第 26 / 30 轮·该轮第 7 段`），条数只留在调试日志里：人按轮说话，条数是实现细节
- 最近 30 轮实测跨 **464 条**（15.5 条/轮）。想当然按「30 轮 = 60 条」算，窗口会缩到只有 4 轮
- DSH 会把运行期元数据也存成 `user/message`（`Current runtime context…`、`Time sampled while preparing turn…`、图片 sha256 行、上下文压缩插入的 `This is an automatically generated checkpoint…`）。这些**不算一轮**，否则同一个会话里 156 条元数据会把窗口整整放大一倍——早期版本就是这么把 30 轮算成 8 轮的
- 只索引**当前这一个会话**——跳不到别的会话
- 按 zstd 帧推进、每次吃 1 MB，索引没跑完时结果会标「索引中」并自动续查
- 为什么只搜 30 轮：整会话搜索连同跳转要翻几百次「加载更早」，实测慢到没法用。30 轮是「够找刚说过的话」和「跳得动」之间的折中

### 跳转：整行比对 + scrollIntoView

命中带编号：`助手 · 第 1864 / 2020 条`。回车后：

1. **压扁比对**：宿主给的是原始 Markdown（`| \`插件\` | 命中 |`），页面是渲染后的纯文本。
   两边都过一遍 `squash()`——去掉所有空白、标点、反引号、表格竖线——再比对，这是唯一可靠的比较形式。
2. **整行命中**：先枚举页面上的行元素（`[class*=flowItem]`、`[class*=userRow]`，去掉互相嵌套的重复项），
   再逐行看有没有哪一条包含这段 120 字符的针孔。命中缩小到 24 字符为止，不会退化成「随便撞一条」。
3. **翻页找旧消息**：列表是「加载更早」式分页，旧消息根本不在 DOM 里。
   命中不了就反复点「加载更早」（上限 40 批——30 轮最远能有四百来条，每批约 15 行，留足余量；连续两轮没长大就停）。
   每轮**只比对刚插进来的那批旧行**（`rowsBefore(pivot)`），行文本压扁结果用 `WeakMap` 缓存；
   等的是 `MutationObserver` 而不是固定毫秒——早期版本每轮死等 700ms，60 轮就是 42 秒，现在通常一轮 50~150ms。
4. **滚动**：`scrollIntoView({block:'center'})`，之后测 `getBoundingClientRect()` 确认真的进了视口；
   没进就写 `scrollTop`，再没进就发合成 `WheelEvent`，最后重试一次 `scrollIntoView`。
5. **标记**：在 `document.body` 上画一个固定定位的黄框 +「第 N 条」标签，2.6 秒淡出。
   不碰目标元素自身的样式——React 重渲染会把内联样式抹掉。

### 会话是怎么认出来的（以及认错了会怎样）

页面没有 URL 路由，所以「当前是哪个会话」只能从 DOM 推断：找 `aria-current` / `data-active` 的元素，
拿它的文字去匹配会话列表里的标题。标题重复或侧栏改版时可能认错。

所以搜索请求会带上「客户端以为的标题」（`t=`），宿主回传它实际读到的标题：

- 对不上 → 返回 `sessionMismatch`，页面提示「疑似搜错会话（宿主说实际是「…」）」，不再拿错会话的结果冒充
- 会话 ID 不存在 → 返回 `sessionMissing`，停止轮询，而不是悄悄去搜最近那个会话

标题比较只取前 12 个「压扁」字符——侧栏标题本身是截断过的，比全长必然失败。

#### 两个踩过的坑（写在这里免得以后又踩）

- **`[data-conversation-scroll]` 的 `scrollTop` 写不动。** 它报告 `scrollHeight`/`clientHeight`，像滚动容器，
  其实是外层壳；真滚的是里面的元素。所以滚动手段按「先 `scrollIntoView`、后写 `scrollTop`」排。
- **`scrollHeight > clientHeight` 不代表能滚。** 无障碍隐藏元素（`visuallyHidden`、`sr-only`）也能通过
  「赋值 + 读回」测试，但滚它没有任何视觉效果。所以判断滚动容器还要求 `clientHeight ≥ 80`、矩形有尺寸。

每次跳转都会往 `~/.dsh/dsh-command-diag.log` 写一行 `reveal`，带 `method` / `top` / `inView`，
能直接看出是哪一步生效、有没有真的进视口。

**命中之间来回跳：** `Alt+↓` / `Alt+↑` 直接在命中间平移，**面板不关**。看到对的再回车。

**空查询按使用频率排：** 常用的动作会浮上来（次数 + 24 小时内用过加权，存在 `localStorage.dshcUsage`）。

## 装法

### 给别人装：走 DSH 自带的插件管理

设置 → 插件 → 安装，填下面任一种（`dsh-plugin-manager` 支持这四种 spec，底层是 `pnpm add`）：

| 填什么 | 说明 |
|---|---|
| `dsh-command` | npm 包名（发布后可用，这是最省事的方式） |
| `github:Mikasa1124/dsh-command` | 直接从 GitHub 装，不需要发 npm |
| `D:\path\to\dsh-command` | 本地目录，开发时用 |
| `https://…/dsh-command-0.2.0.tgz` | tarball |

装完**重启 DSH**（插件树在启动时组装）。卸载同样在插件管理里做。

### 兼容性

DSH 装包前会先 `pnpm view <spec> name version engines peerDependencies`，不满足就报 `incompatible-version` 并拒绝安装。本包声明：

```json
"engines": { "node": ">=20.0.0" },
"peerDependencies": { "@deepseek-ai/dsh-app-boot": ">=0.2.0" }
```

DSH 0.2.x 实测可用。插件读的是宿主会话文件（`~/.dsh/sessions/**/session.v4.jsonl.zstd`）和页面 DOM 结构，**DOM 改版会先影响跳转**，这时搜索仍然正常、只是落地可能提示找不到——不会静默跳错。

### 手工装（不想用插件管理时）

```
git clone https://github.com/Mikasa1124/dsh-command.git
```

把整个目录放进 profile 的 `node_modules`，并让它的 `dsh.bundle.patch` 把插件插进插件图（`node_modules/dsh-command` 是**真实副本**，不是软链）：

```
~/.dsh/profiles/desktop/node_modules/dsh-command/
  client.js            # 面板本体（浏览器侧，构建产物）
  index.js             # 宿主侧：读会话文件、建索引、跑搜索
  package.json          # 声明 dsh.client + dsh.bundle.patch
  cordis.patch.yml      # - insert: [{ id: dsh-command, name: dsh-command }]
```

改完文件**必须整机重启**，只刷页面不行：插件包按 `?rev=` 走版本化 URL，rev 对不上的包会被直接拒掉，报 `web boot: 1 entry did not activate`。

### 同步前一定先退出应用

**DSH 运行中不要去覆盖 `node_modules/dsh-command/` 里的文件。** 这些文件被监视，一改就触发插件树热重载；而内置的 `dsh-desktop-host` 重载路径有 bug——它会在已经销毁的 context 上继续 `ctx.plugin()`，抛 `CordisError: cannot create effect on inactive context`（`INACTIVE_EFFECT`），宿主进程直接死掉。之后每次启动都卡在：

```
Error: desktop welcome: Web authentication failed
```

表现就是「DSH 打不开了」，而且看起来像是插件的问题。这不是本插件抛的异常（本插件宿主每次都正常 `host-routes-ready`），但覆盖动作是触发器。

所以 `sync.cjs` 现在是硬拦截：检测到应用在跑会直接退出（退出码 2），提示先完全退出。确实要强行覆盖就加 `--force`，覆盖完立刻整机重启。只想体检不写文件用 `--check`。

### 插件「消失」了？先看 bundles

DSH 的插件树只从 profile 的 `dsh.profile.bundles` 组装（`dsh-app-boot/lib/index.js`：先按顺序应用各 bundle 的 `dsh.bundle.patch`，再叠用户 patch 层）。**文件在 `node_modules` 里、依赖也声明了，只要不在 bundles 里就不会加载。**

DSH 自带的恢复流程 `sanitizeProfile()` 会把这个列表重置成调用方给的那几个包——第三方插件会被一起摘掉，看起来像"插件没了"，其实是开关被关了。三个文件（`cordis.yml`、`cordis.patch.yml`、`package.json`）都还在原地。

```
node enable.cjs --check   # 只诊断：哪些包已安装却没启用
node enable.cjs           # 复原（应用在跑会拒绝，退出码 2）
```

判断依据不是写死的名单，而是 DSH 自己的安装规则：依赖里有、且 `package.json` 声明了 `dsh.bundle.patch`、且 patch 文件存在 → 就该在 bundles 里。写回前会留 `package.json.bak-enable-<时间戳>`。

### provider 配置也可能被一起换掉

恢复流程同样会重写 profile 的 `cordis.patch.yml`。实测那次之后，用户的 `company-dsh-plan` / `company-dsh-recharge`（Wetokens，各 9 个模型）整段消失，只剩一个 `ym-code-pro`。

```
node restore-llm.cjs --check   # 按 provider 数量最全的备份，列出会补回什么
node restore-llm.cjs           # 写回（运行中会拒绝）
```

脚本会顺带检查每个 provider 的 `apiKeyEnv` 能否在 `~/.dsh/.credentials.yaml` 的 `refs` 或环境变量里找到——密钥都丢了的 provider，补回配置也连不通，需要先在设置里重新填密钥。

## 动作一览

| 输入 | 做什么 |
|---|---|
| `压缩上下文` | 插入 `/compact` |
| `清空上下文` | 插入 `/clear` |
| `切换模型` | 插入 `/model` |
| `权限设置` | 插入 `/permissions` |
| `聚焦输入框` | 光标跳到输入框 |
| `复制页面地址` | 复制当前 Web GUI 地址 |
| `复制工作区路径` | 复制工作目录 |
| `重载客户端` | 重载 Web 前端（客户端改动生效） |
| `写一条诊断` | 往 diag 日志写一行，确认插件活着 |
| `诊断跳转` | 打印对话区逐层结构（`chain`）与行元素数 |
| `诊断滚动` | 列出候选滚动容器 + 「赋值能否读回」，判断谁真的能滚 |
| `/plan` `/goal` `/export` `/file` | 斜杠命令直通 |

## 能调什么

窗口轮数默认 **30**，可改（5–200）。在 profile 的 `cordis.patch.yml` 里给插件加 `config`：

```yaml
- insert:
    - id: dsh-command
      name: 'dsh-command'
      config:
        recentTurns: 60
```

> **轮数越大越慢。** 窗口按轮数扩宽，跳转时还要多翻几次「加载更早」，落地更慢。
> 超过 60 轮，两处「没有匹配」提示后面会直接说明「已设 N 轮，轮数越大跳转越慢」。
> 实测本会话 30 轮 = 464 条消息；200 轮会宽到近 3000 条。

配置只在**启动时**读一次（热改容易让宿主和客户端两头不同步），改完重启 DSH。

## 开发自检

> 下面这些 `sync.cjs` / `enable.cjs` / `restore-llm.cjs` / `set-default-model.cjs` / `install-when-closed.mjs`
> 是**作者本机运维脚本**，操作的是 `~/.dsh/profiles/desktop` 这个具体 profile，**不随 npm 包发布**
> （`package.json` 的 `files` 里没有它们）。别人就用不到，也不用管。

```
node build.cjs      # core.js 内联进模板，产出 client.js，带语法检查
node selftest.mjs   # 87 项断言：匹配器、宿主解码、符号完整性（防 ReferenceError）
node sync.cjs --check   # 只体检不写文件：比对 sha1、校验 JSON/YAML 没坏
node sync.cjs       # 同步到 profile；应用在跑会拒绝（退出码 2），须先完全退出
node install-when-closed.mjs   # 先跑这个，再去关 DSH：它等到应用退出后自动 sync，装完提示重开
node probe-load.cjs client.js   # 离线假浏览器里跑一遍注册 + factory + apply
node probe-core.mjs             # 匹配器边界：中文子序列、别名、乱码、超长、空白偏移
node probe-index.mjs            # 索引行为：追加写入不重建、文件变小才重建、LRU 上限
node probe-perf.mjs             # 实测：真实会话建索引耗时 / 缓存后查询耗时
node rollback.cjs   # 出问题回滚到已知可启动的提交
```

`selftest.mjs` 里那条「没有调用未定义的函数」是保命的：区间替换代码时漏掉函数定义，会在这里直接报红，不会装到你机器上再炸 `import failed`。

## 许可

MIT


## 搜索范围

只搜当前会话的最近 30 轮——按**你的提问数**算，实测约 396 条消息。更早的内容不进索引：跳到窗口外会提示「对话太远」，而不是假装找到了。
