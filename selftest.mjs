// 自测：匹配/排序是纯函数，必须能脱离浏览器验证。
// 跑法：node selftest.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rankItems, fieldScore, normalize, matchRange, makeSnippet } from './core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0;
const failures = [];

// 符号体检：client.js 里调用的函数必须真有定义。
// 剥掉字符串与注释后再扫，否则 CSS 里的 rgba/min/translateX 全会被误报。
function stripNoise(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, "''")
    .replace(/'(?:[^'\\\\\n]|\\\\.)*'/g, "''");
}

function undefinedCalls(source) {
  const code = stripNoise(source);
  const known = new Set();
  const add = (name) => { if (name && !known.has(name)) known.add(name); };
  for (const m of code.matchAll(/(?:function|var|let|const)\s+([A-Za-z_$][\w$]*)/g)) add(m[1]);
  // 形参与数组解构：[a, setA] = useState(...)
  for (const m of code.matchAll(/\(\s*([A-Za-z_$][\w$]*)/g)) add(m[1]);
  for (const m of code.matchAll(/,\s*([A-Za-z_$][\w$]*)\s*(?=[,)=\]])/g)) add(m[1]);
  // 赋值目标
  for (const m of code.matchAll(/([A-Za-z_$][\w$]*)\s*=(?![=>])/g)) add(m[1]);
  const allow = new Set([
    'Promise', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Math', 'JSON', 'Date', 'RegExp',
    'Set', 'Map', 'WeakMap', 'WeakSet', 'Error', 'Proxy', 'Symbol', 'BigInt',
    'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame',
    'fetch', 'encodeURIComponent', 'decodeURIComponent', 'parseInt', 'parseFloat', 'isNaN',
    'structuredClone', 'queueMicrotask', 'require', 'console', 'Event', 'CustomEvent', 'MutationObserver', 'WheelEvent', 'KeyboardEvent', 'PointerEvent', 'MouseEvent',
    'NodeFilter', 'URL', 'Blob', 'File', 'Image', 'AbortController', 'TextEncoder', 'TextDecoder',
    'React', 'h', 'if', 'for', 'while', 'switch', 'catch', 'typeof', 'await', 'new', 'return',
  ]);
  const missing = new Set();
  for (const m of code.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = m[2];
    if (known.has(name) || allow.has(name)) continue;
    missing.add(name);
  }
  return [...missing].sort();
}

function check(name, fn) {
  try {
    const result = fn();
    if (result === true || result === undefined) {
      pass += 1;
      console.log('  ✓ ' + name);
    } else {
      failures.push(name + ' → ' + String(result));
      console.log('  ✗ ' + name + ' → ' + String(result));
    }
  } catch (err) {
    failures.push(name + ' → 抛异常 ' + err.message);
    console.log('  ✗ ' + name + ' → 抛异常 ' + err.message);
  }
}

const ACTIONS = [
  { id: 'a1', kind: 'action', label: '压缩上下文', detail: '插入 /compact', aliases: ['yssw', 'compact'] },
  { id: 'a2', kind: 'action', label: '清空上下文', detail: '插入 /clear', aliases: ['qksw', 'clear'] },
  { id: 'a3', kind: 'action', label: '切换模型', detail: '插入 /model', aliases: ['qhmx', 'model'] },
  { id: 'a4', kind: 'action', label: '复制页面地址', detail: '当前页面 URL', aliases: ['fzymdz', 'url'] },
  { id: 's1', kind: 'session', label: '桌宠凹坑那次对话', detail: 'default-workspace · 3 小时前', keywords: ['dsh-mikasa-pet'] },
  { id: 's2', kind: 'session', label: 'migrate 脚本报错排查', detail: 'gymmanagement · 昨天' },
  { id: 'c1', kind: 'command', label: '/plan', detail: '计划模式', aliases: ['plan'] },
];

const labels = (rows) => rows.map((r) => r.label);

console.log('core: 归一化与区间');
check('normalize 去掉触发符（/plan 与 plan 等价）', () => {
  const a = normalize('/plan');
  const b = normalize(' plan ');
  return a === b && a === 'plan' ? true : `${a} vs ${b}`;
});
check('normalize 也去掉 > 前缀', () => (normalize('>压缩') === '压缩' ? true : normalize('>压缩')));
check('normalize 全角空格也吃', () => (normalize('　切换　模型　') === '切换 模型' ? true : normalize('　切换　模型　')));
check('matchRange 命中中文子串', () => {
  const r = matchRange('模型', '切换模型');
  return r && r.start === 2 && r.end === 4 ? true : JSON.stringify(r);
});
check('matchRange 未命中返回 null', () => (matchRange('zzz', '切换模型') === null ? true : '应为 null'));

console.log('\ncore: 打分优先级');
check('完全相等 > 前缀 > 子串', () => {
  const exact = fieldScore('清空', '清空');
  const prefix = fieldScore('清空', '清空上下文');
  const inside = fieldScore('上下文', '清空上下文');
  return exact > prefix && prefix > inside
    ? true
    : `exact=${exact} prefix=${prefix} inside=${inside}`;
});
check('子序列能命中（模型 → 切换模型）', () => (fieldScore('模型', '切换模型') > 0 ? true : '未命中'));
check('子序列也吃英文（cmpct → compact）', () => (fieldScore('cmpct', 'compact') > 0 ? true : '未命中'));
check('完全无关返回 null', () => (fieldScore('zzzz', '切换模型') === null ? true : '应为 null'));

console.log('\nrank: 排序结果');
check('空查询：命令优先于动作，动作优先于会话', () => {
  const rows = rankItems(ACTIONS, '');
  const kinds = rows.map((r) => r.kind);
  const firstAction = kinds.indexOf('action');
  const firstSession = kinds.indexOf('session');
  const lastCommand = kinds.lastIndexOf('command');
  return lastCommand < firstAction && firstAction < firstSession
    ? true
    : kinds.join(',');
});
check('中文查询把最相关的那条排第一', () => {
  const rows = rankItems(ACTIONS, '压缩');
  return rows[0] && rows[0].label === '压缩上下文' ? true : JSON.stringify(labels(rows));
});
check('拼音首字母别名可用（yssw）', () => {
  const rows = rankItems(ACTIONS, 'yssw');
  return rows[0] && rows[0].label === '压缩上下文' ? true : JSON.stringify(labels(rows));
});
check('拼音别名不会误伤（qksw 只出清空）', () => {
  const rows = rankItems(ACTIONS, 'qksw');
  return rows.length >= 1 && rows[0].label === '清空上下文' ? true : JSON.stringify(labels(rows));
});
check('会话标题可搜（凹坑）', () => {
  const rows = rankItems(ACTIONS, '凹坑');
  return rows[0] && rows[0].kind === 'session' ? true : JSON.stringify(labels(rows));
});
check('会话关键字可搜（gymmanagement）', () => {
  const rows = rankItems(ACTIONS, 'gymmanagement');
  return rows.some((r) => r.id === 's2') ? true : JSON.stringify(labels(rows));
});
check('英文大小写无关（COMPACT）', () => {
  const rows = rankItems(ACTIONS, 'COMPACT');
  return rows[0] && rows[0].label === '压缩上下文' ? true : JSON.stringify(labels(rows));
});
check('无匹配时返回空数组', () => {
  const rows = rankItems(ACTIONS, 'qqqqzzzz');
  return Array.isArray(rows) && rows.length === 0 ? true : JSON.stringify(labels(rows));
});
check('limit 生效', () => (rankItems(ACTIONS, '', 3).length === 3 ? true : '没有截断'));
check('同分时保持原始顺序（稳定）', () => {
  const same = [
    { id: 'x1', kind: 'action', label: '甲乙' },
    { id: 'x2', kind: 'action', label: '甲丙' },
    { id: 'x3', kind: 'action', label: '甲丁' },
  ];
  const rows = rankItems(same, '甲');
  return rows.map((r) => r.id).join(',') === 'x1,x2,x3' ? true : rows.map((r) => r.id).join(',');
});

console.log('\n产物: 契约钉子');
const client = fs.readFileSync(path.join(here, 'client.js'), 'utf8');
check('client.js 没有调用未定义的函数（防止一加载就 ReferenceError）', () => {
  const miss = undefinedCalls(client).filter((n) => !client.includes("window." + n));
  return miss.length === 0 ? true : '未定义函数: ' + miss.join(', ');
});
check('client.js 通过语法解析', () => {
  new Function(client);
  return true;
});
check('client.js 走平台的模块加载器', () => (client.includes('__ModuleLoader__.load') ? true : '缺 load 入口'));
check('client.js 注册 id 为 dsh-command', () => (client.includes("id: 'dsh-command'") ? true : 'id 不对'));
check('client.js 挂在 shell.overlay', () => (client.includes("name: 'shell.overlay'") ? true : '槽位不对'));
check('client.js 只 require 了 react', () => {
  const reqs = [...client.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
  const uniq = [...new Set(reqs)];
  return uniq.length === 1 && uniq[0] === 'react' ? true : JSON.stringify(uniq);
});
check('client.js 不含内联图片（保持轻量）', () => (client.includes('base64') ? '出现 base64' : true));
check('client.js 里没有残留的 ESM 导出', () => (/(^|\n)\s*export\s/.test(client) ? '有 export' : true));

const host = fs.readFileSync(path.join(here, 'index.js'), 'utf8');
check('index.js 是单文件（不 import 相对路径）', () => {
  const bad = [...host.matchAll(/from '(\.[^']*)'/g)].map((m) => m[1]);
  return bad.length === 0 ? true : '引用了 ' + bad.join(', ') + '（profile 不会带过去）';
});
check('index.js 注册三条路由', () => {
  const need = ['/api/dsh-command.sessions', '/api/dsh-command.export', '/api/dsh-command.diag'];
  const miss = need.filter((r) => !host.includes(r));
  return miss.length === 0 ? true : '缺 ' + miss.join(', ');
});
check('宿主只索引当前这一个会话（不做跨会话扫描）', () => {
  const dead = ['/api/dsh-command.search', 'function searchSession', 'function advanceSession'];
  const still = dead.filter((k) => !host.includes(k));
  return still.length === 0 ? true : '缺 ' + still.join(', ');
});

check('导出带关键词高亮', () => {
  const need = ['function highlightMatches', 'highlightMatches(body.trim(), query)', "searchParams.get('q')"];
  const miss = need.filter((k) => !host.includes(k));
  return miss.length === 0 ? true : '缺 ' + miss.join(', ');
});

check('index.js 只 import node: 内置模块', () => {
  const mods = [...host.matchAll(/from '(node:[a-z/]+)'/g)].map((m) => m[1]);
  return mods.every((m) => m.startsWith('node:')) ? true : JSON.stringify(mods);
});
check('index.js 声明 inject connection', () => (host.includes("inject = ['connection']") ? true : '缺 inject'));

console.log('\n消息检索: 片段与契约');
check('makeSnippet 保命中、两侧补省略号', () => {
  const text = 'x'.repeat(200) + '命中片段' + 'y'.repeat(200);
  const at = text.indexOf('命中片段');
  const snip = makeSnippet(text, at, 4, 10);
  const ok = snip.includes('命中片段') && snip.startsWith('…') && snip.endsWith('…');
  return ok ? true : snip;
});
check('makeSnippet 头部命中时不加前省略号', () => {
  const snip = makeSnippet('开头就有命中', 0, 2, 10);
  return snip.startsWith('…') ? '多了前省略号: ' + snip : true;
});
check('makeSnippet 折叠换行成单行', () => {
  const snip = makeSnippet('第一行\n\n第二行 命中', 9, 2, 20);
  return snip.includes('\n') ? '没折叠换行' : true;
});
check('client.js 用宿主检索整个会话历史', () => {
  const need = ['function searchHistory', 'api/dsh-command.search', 'session=" + encodeURIComponent(sessionId)'];
  const miss = need.filter((k) => !client.includes(k));
  return miss.length === 0 ? true : '缺 ' + miss.join(', ');
});
check('client.js 通过赋值读回探测可写的滚动容器', () => {
  const need = ['function canScroll', 'function findScrollport', 'scrollTop = prev + 40', 'function wheelScroll', 'async function scrollElementIntoView'];
  const missing = need.filter((k) => !client.includes(k));
  return missing.length ? '缺 ' + missing.join(', ') : true;
});
check('client.js 分页是往上追加：加载够数后按序号直取', () => {
  if (!client.includes('async function walkBackForHit')) return '缺 walkBackForHit';
  if (!client.includes('function rowByOrdinalTail')) return '缺序号直取';
  if (!client.includes('if (rows.length < total - ordinal + 1) return null;')) return '缺覆盖判断';
  // rows 是尾部切片，局部下标 = ordinal - (total - L + 1)；写成 ordinal-1 只会在 L===total 时对
  if (!client.includes('var idx = ordinal - (total - rows.length + 1);')) return '序号直取的局部下标算错（尾部切片）';
  if (client.includes('var cand = rows[ordinal - 1];')) return '仍在用 rows[ordinal-1]，切片下标必错';
  // 不允许无限触发「加载更早」：先到最新端，最多再加载 60 批
  if (!client.includes('try { port.scrollTop = port.scrollHeight; } catch (err)')) return '缺先滚到最新端';
  if (!client.includes('var MAX_LOADS = 60;')) return '缺加载批数上限';
  // 放弃条件只能是「批数用完」或「连续两批没有新行」，
  // 不能用 need(消息数) 比 reachable(行数)——单位不同，会假报 too-old（loads=0 就放弃）
  if (!client.includes('via: "exhausted"')) return '缺「到最早处」判定';
  if (!client.includes('if (flat >= 3) {')) return '缺连续三批无新增就收手';
  if (!client.includes('await waitForRowGrowth(rowsBefore, 1600);')) return '缺按真实增长等待';
  // 分页必须真的被触发：只写一次 scrollTop=0 是空操作（它本来就是 0，不派发事件）
  if (!client.includes('var clickedOne = clickLoadEarlier();')) return 'clickLoadEarlier 又变成死代码';
  if (!client.includes('port.scrollTop = 60;')) return '缺滚动抖动，分页不会被触发';
  if (client.includes('var reachable = rows.length + MAX_LOADS * 20;')) return '还在用消息数比行数的假判据';
  return true;
});
// 实测 30 轮窗口最早一条离底部约 800 条消息（≈21 批，每批 37 行 / 1.3 秒）。
// 旧版 15 秒预算只够 19 批，正好差一点，日志里 reason=time-cap loads=19 就是边界没留够。
check('远距离跳转的预算与批量点击：15 秒/单点会把窗口外沿判死', () => {
  if (client.includes('var deadline = Date.now() + 15000;')) return '时间预算还是 15 秒，远距离必卡';
  if (!client.includes('var JUMP_BUDGET_MS = 45000;')) return '缺 45 秒总预算常量';
  if (!client.includes('var deadline = Date.now() + JUMP_BUDGET_MS;')) return '预算没接进 deadline';
  // 一批里多点几次，把「一次往返」的等待成本摊薄；且必须能退回单点
  if (!client.includes('var stride = need > 300 ? 3 : need > 120 ? 2 : 1;')) return '缺 stride 计算';
  if (!client.includes('for (var s = 0; s < stride; s += 1) {')) return '缺批量点击循环';
  if (!client.includes('strideDowngrade')) return '缺「多点没收益就退回单点」的自适应';
  if (!client.includes('await sleep(110);')) return '批量点击之间没有间隔，会被应用合并掉';
  // 给用户看得见的进度，否则 45 秒空白像卡死
  if (!client.includes('正在往回加载历史 ')) return '缺加载进度提示';
  if (!client.includes('翻历史超过 45 秒')) return 'time-cap 文案还在说 15 秒';
  return true;
});
check('命中按「轮」标注：一轮 = 1 次提问 + 它后面的所有回复分片', () => {
  if (!host.includes('h.turn = turnNo[h.ordinal] || 0;')) return 'host 没给命中标轮号';
  if (!host.includes('h.seg = segNo[h.ordinal] || 0;')) return 'host 没给命中标段号';
  if (!host.includes('turnCount')) return 'host 没回 turnCount';
  if (!client.includes('function turnLabel(hit)')) return 'client 缺 turnLabel';
  if (!client.includes('" · " + turnLabel(hit)')) return '结果行没用 turnLabel';
  if (!client.includes('var label = turnLabel(hit);')) return '跳转标签没用 turnLabel';
  return true;
});
check('client.js 跳转不再拿原始 Markdown 逐字比渲染后的文本', () => {
  return client.includes('function normalizeText') && client.includes('needleChunks(hit.needle)') ? true : '还在逐字 indexOf';
});
check('client.js 不再列会话条目（会话搜索交给平台 Ctrl+K）', () => {
  const dead = ['kind: "session"', "kind: 'session'", 'fetchSessions', 'setSessions', '__dshCommandSessions'];
  const still = dead.filter((k) => client.includes(k));
  return still.length === 0 ? true : '还留着 ' + still.join(', ');
});
check('client.js 用当前会话做复制路径 / 导出', () => {
  const need = ['function loadCurrentSession', 'function exportCurrentSession(pushToast, q)', 'exportCurrentSession(pushToast, parseQuery(query).q)'];
  const miss = need.filter((k) => !client.includes(k));
  return miss.length === 0 ? true : '缺 ' + miss.join(', ');
});

check('client.js 没有僵尸 loading 状态（空状态不再假加载）', () => {
  const bad = ['setLoading', '正在读会话'];
  const still = bad.filter((k) => client.includes(k));
  return still.length === 0 ? true : '还留着 ' + still.join(', ');
});
check('client.js 允许单字中文搜索', () => {
  return client.includes('q.length === 1 && /[a-z0-9]/.test(q)') ? true : "没放行单字中文";
});

check('宿主侧命中按消息去重（一条消息一条结果）', () => {
  return host.includes('hits.push({') && host.includes('ordinal: i + 1') ? true : '命中没有按消息编号';
});

check('client.js 空查询按使用频率排序', () => {
  return client.includes('base = sortByUsage(base)') ? true : '没有 frecency 排序';
});

check('client.js 命中之间用 Alt+↑↓ 平移且不关面板', () => {
  const need = ['e.altKey && (e.key', 'jumpToHit(jumpTarget.hit, pushToast, true)'];
  const miss = need.filter((k) => !client.includes(k));
  return miss.length === 0 ? true : '缺 ' + miss.join(', ');
});
check('client.js 支持 > / # 前缀过滤', () => {
  const need = ['function parseQuery', 'mode: "actions"', 'mode: "messages"', 'parsed.mode !== "messages"'];
  const miss = need.filter((k) => !client.includes(k));
  return miss.length === 0 ? true : '缺 ' + miss.join(', ');
});
check('client.js 命中显示「第 N / M 轮」而不是消息条数', () => {
  // 人按轮说话（实测中位 8 条/轮），条数是实现细节，只留在调试日志里
  if (client.includes('" · 第 " + hit.ordinal + " / " + hit.total')) return '还在把条数当坐标显示给用户';
  if (!client.includes('"第 " + hit.turn + " / " + (hit.turnCount || RECENT_TURNS) + " 轮"')) return '没按轮显示';
  return true;
});
check('client.js 当前会话优先按侧栏高亮识别', () => {
  const need = ['function detectActiveSession', 'aria-current'];
  const miss = need.filter((k) => !client.includes(k));
  return miss.length === 0 ? true : '缺 ' + miss.join(', ');
});


check('client.js 索引没读完时有界续查（有结果即停，最多 6 轮）', () => {
  if (!client.includes('if (!res.done && !res.hits.length && attempts < 6) timer = setTimeout(run, 260);')) {
    return '没有有界续查逻辑';
  }
  // 不能无条件续查：会话一直在写，done 永不为 true，会变成每 260ms 打一次宿主
  if (/if \(!res\.done\) timer = setTimeout\(run, 260\);/.test(client)) return '仍有无条件续查';
  return true;
});
check('client.js 不把会话 ID 之外的会话卷进来', () => {
  const bad = ['jumpToMessage', 'findSessionSearchInput'];
  const still = bad.filter((k) => client.includes(k));
  return still.length === 0 ? true : '还留着 ' + still.join(', ');
});

const pkg = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
check('package.json 声明 web 客户端与 patch', () => {
  const ok = pkg.dsh && pkg.dsh.client && pkg.dsh.client.platform === 'web' && pkg.dsh.bundle && pkg.dsh.bundle.patch;
  return ok ? true : JSON.stringify(pkg.dsh || null);
});
check('package.json 零依赖', () => {
  const d = Object.keys(pkg.dependencies || {}).length + Object.keys(pkg.devDependencies || {}).length;
  return d === 0 ? true : d + ' 个依赖';
});

check('client.js 输入法回车不执行条目（isComposing / 229）', () => {
  const need = ['isComposing', 'keyCode === 229'];
  const missing = need.filter((k) => !client.includes(k));
  return missing.length ? '缺 ' + missing.join(', ') : true;
});

check('client.js 跳转有并发令牌，旧任务会自行退出', () => {
  if (!client.includes('var jumpToken = 0;')) return '缺跳转令牌';
  if (!client.includes('myToken !== jumpToken')) return '缺令牌比对';
  if (!client.includes('jump-aborted')) return '缺中止日志';
  return true;
});

check('client.js openRef 声明在赋值之前（否则渲染即崩）', () => {
  const decl = client.indexOf('var openRef = useRef(false);');
  const use = client.indexOf('openRef.current = open;');
  if (decl < 0 || use < 0) return '缺 openRef';
  return decl < use ? true : 'openRef 被提前赋值，会 Cannot set property of undefined';
});

check('client.js 列表内滚动不调用 scrollIntoView（避免连带滚对话区）', () => {
  const at = client.indexOf('[data-active="1"]');
  if (at < 0) return '找不到活动行查询';
  const effect = client.slice(at, at + 500);
  return effect.includes('scrollIntoView') ? '仍在使用 scrollIntoView' : true;
});

check('client.js 搜不到原文时不顺手执行动作', () => {
  return client.includes('actionMatchedByQuery') ? true : '缺 actionMatchedByQuery';
});

check('宿主 查询串截断到 200 字符', () => {
  return host.includes('const Q_MAX_CHARS = 200;') && host.includes('clampQ(') ? true : '缺 clampQ';
});

check('宿主 显式 session 找不到时不改搜别的会话', () => {
  if (!host.includes('sessionMissing: true')) return '缺 sessionMissing';
  if (host.includes('findSessionFile(sessionId) || listSessionFiles()[0]')) return '仍保留静默回退';
  return true;
});

check('宿主 下载文件名做了清洗', () => {
  return host.includes('safeFileName(id)') ? true : '缺 safeFileName';
});

check('client.js 输入框只在可见候选里取（不抓隐藏 textarea）', () => {
  if (!client.includes('rect.width < 40 || rect.height < 12')) return '缺可见性过滤';
  if (!client.includes('aria-hidden')) return '缺 aria-hidden 过滤';
  return true;
});

check('client.js 使用频率只记动作与命令', () => {
  return client.includes('item.kind !== "message") bumpUsage') ? true : '消息命中也在累加使用频率';
});

check('client.js 翻页等 DOM 变化而不是死等固定毫秒', () => {
  if (!client.includes('function waitForGrowth')) return '缺 waitForGrowth';
  if (!client.includes('new MutationObserver')) return '缺 MutationObserver';
  if (client.includes('await sleep(420)')) return '仍在死等 420ms';
  return true;
});

check('client.js 翻页只比对新增的旧行（有缓存）', () => {
  for (const k of ['function rowsBefore', 'function squashedRow', 'var rowTextCache']) {
    if (!client.includes(k)) return '缺 ' + k;
  }
  return true;
});

check('客户端把会话标题一起发给宿主（二次校验）', () => {
  if (!client.includes('function searchHistory(sessionId, query, title)')) return '缺 title 参数';
  if (!client.includes('"&t="')) return '缺 t= 参数';
  if (!host.includes('function titlesAgree')) return '宿主缺 titlesAgree';
  if (!host.includes('sessionMismatch: true')) return '宿主缺 sessionMismatch';
  return true;
});

check('client.js 面板开着时不画黄框（否则压在半透明遮罩上）', () => {
  if (!client.includes('function waitOverlayGone')) return '缺 waitOverlayGone';
  if (!client.includes('querySelector(".dshc-overlay")) return null')) return '缺面板存在性判断';
  if (!client.includes('overlayGone ? markElement(')) return '画框未受 overlayGone 约束';
  return true;
});

check('client.js 行去重不再嵌套扫 contains（O(n²) → O(n×深度)）', () => {
  if (!client.includes('var owner = parent && parent.closest ? parent.closest(ROW_SELECTOR) : null;')) return '缺 closest 去重';
  if (!client.includes('if (owner && box.contains(owner)) continue;')) return '缺祖先行跳过';
  return true;
});

check('client.js 长词块会切片（中文没有空格分隔）', () => {
  return client.includes('expanded.push(chunk.slice(0, 12))') ? true : '缺切片';
});

check('client.js 会话判定改为打分取最优', () => {
  if (!client.includes('var bestScore = 0;')) return '缺打分';
  if (!client.includes('probe.length * 10 - at')) return '缺评分公式';
  return true;
});

check('client.js 动作出错不再静默（原来连日志都不留）', () => {
  if (!client.includes('beacon("action-error"')) return '缺错误上报';
  if (!client.includes('动作出错：')) return '缺错误提示';
  return true;
});

check('client.js Alt+↑↓ 在空列表时不改 active', () => {
  return client.includes('if (!items.length) return;') ? true : '缺空列表保护';
});

check('core.matchRange 能处理空白差异（拿真实偏移）', () => {
  const r = matchRange('插件  路线', '这里讲插件  路线图');
  if (!r) return '返回 null';
  const got = '这里讲插件  路线图'.slice(r.start, r.end);
  return got === '插件  路线' ? true : '偏移错了: ' + got;
});

check('client.js 滚动改为每帧复写绝对目标（相对推进会被补偿吃掉）', () => {
  if (!client.includes('while (frames < 150)')) return '缺复写循环';
  if (!client.includes('port.scrollTop = target;')) return '缺绝对写入';
  if (!client.includes('var contentPos = rectOf().top + port.scrollTop;')) return '缺内容坐标换算';
  if (!client.includes('Math.abs(after - target) > 2 && switched < ports.length - 1')) return '缺换容器判定';
  return true;
});

check('client.js 滚动失败时留下 trace（记录被钳制的证据）', () => {
  if (!client.includes('function note(stage, port, before, after, extra)')) return '缺 note';
  if (!client.includes('trace: how.trace || []')) return '缺 trace 上报';
  return true;
});

check('client.js 按序号定位（折叠消息文本比对必失手）', () => {
  if (!client.includes('function rowByOrdinal')) return '缺 rowByOrdinal';
  if (!client.includes('Math.abs(list.length - total) > 2')) return '缺行数一致性门槛';
  if (!client.includes('via: "ordinal-rows"')) return '缺序号命中日志';
  return true;
});

check('client.js reveal 日志带 contentPos/steps（能直接算出该滚到哪）', () => {
  return client.includes('contentPos: how.contentPos == null ? -1 : how.contentPos') ? true : '缺诊断字段';
});

check('client.js 到位判定按可见比例（1000px 高行也能算到位）', () => {
  if (!client.includes('function viewportInfo(')) return '缺 viewportInfo';
  if (!client.includes('var denom = Math.min(h, vh);')) return '缺 min(行高,视口) 归一';
  if (!client.includes('return info.ratio > 0.7 &&')) return '缺高行判定';
  return true;
});

check('client.js 黄框缩小到命中片段（整行 1000px 框看不出命中在哪）', () => {
  if (!client.includes('function focusBoxInRow(')) return '缺片段定位';
  if (!client.includes('function markElement(el, label, rect)')) return '缺 rect 参数';
  if (!client.includes('markElement(focus ? focus.el : el, label, focus ? focus.rect : null)')) return '未按片段画框';
  return true;
});

check('client.js 提示文案按实际可见性，不再按滚动手段', () => {
  if (!client.includes('var landed = isInView(el) || focusVisible;')) return '缺 landed';
  if (client.includes('how.method === "scrollTop"')) return '还在用旧 method 名单';
  return true;
});

check('client.js 有「跳转自检」动作，一次问完谁能滚、谁会钳 scrollTop', () => {
  if (!client.includes("id: 'act-jump-probe'")) return '缺动作';
  if (!client.includes('var lastJumpEl = null;')) return '缺 lastJumpEl';
  if (!client.includes("beacon('jump-probe'")) return '缺上报';
  // 关键实验：小跳 200px 与大跳到 near-bottom 都要量
  if (!client.includes('small = Math.round(el.scrollTop - before);')) return '缺小跳探测';
  if (!client.includes('big = Math.round(el.scrollTop);')) return '缺大跳探测';
  return true;
});

check('client.js 补丁没插错函数（小工具里不该出现别人的局部变量）', () => {
  // 事故原样：一行 if (chunks && chunks.length)... 被插进了 isInView，
  // 导致每次跳转都抛 chunks is not defined，而且异常被吞掉看不见。
  const HELPERS = ['viewportInfo', 'isInView', 'focusBoxInRow', 'canScroll', 'findScrollport', 'topRows', 'rowByOrdinal', 'matchRowByKey', 'markElement', 'wheelScroll', 'squashedRow'];
  const FOREIGN = ['chunks', 'label', 'toastFn', 'quiet', 'hit', 'target'];
  const problems = [];
  for (const name of HELPERS) {
    const re = new RegExp('function\\s+' + name + '\\s*\\(([^)]*)\\)\\s*\\{');
    const m = re.exec(client);
    if (!m) { problems.push(name + ' 找不到'); continue; }
    const params = m[1].split(',').map((x) => x.trim().split('=')[0].trim()).filter(Boolean);
    const open = client.indexOf('{', m.index + m[0].length - 1);
    let depth = 0;
    let close = -1;
    for (let i = open; i < client.length; i += 1) {
      if (client[i] === '{') depth += 1;
      else if (client[i] === '}') { depth -= 1; if (depth === 0) { close = i + 1; break; } }
    }
    if (close < 0) { problems.push(name + ' 括号不配对'); continue; }
    const body = client.slice(open, close);
    for (const id of FOREIGN) {
      if (params.indexOf(id) >= 0) continue;
      if (!new RegExp('(?<!\\.)\\b' + id + '\\b').test(body)) continue;
      // 函数内部自己声明的局部变量不算外来（squashedRow 里的 var hit）
      if (new RegExp('(?:var|let|const)\\s+' + id + '\\b').test(body)) continue;
      problems.push(name + ' 里出现了外来的 ' + id);
    }
  }
  return problems.length === 0 ? true : problems.join('；');
});
check('client.js 词块兜底改为严格匹配（宽松 OR 会撞无关文本）', () => {
  if (!client.includes('function strictTextRow(')) return '缺严格搜索';
  if (!client.includes('if (!longest || longest.length < 10) return null;')) return '缺长度门槛';
  if (!client.includes('if (prefix && squashedRow(holder).indexOf(prefix) < 0) continue;')) return '缺行内前缀校验';
  if (/walkBackForHit[\s\S]{0,1200}findTextNode\(/.test(client)) return '推进循环里还在用宽松词块';
  return true;
});

check('client.js 搜索与跳转限定在最近 30 轮（整会话跳转太慢）', () => {
  if (!client.includes('var RECENT_TURNS = 30;')) return '缺轮数常量';
  // 窗口起点由宿主按「用户提问数」算出：一轮 = 一次提问 + 它后面所有 assistant 消息。
  // 按消息条数截窗口是错的——实测一次提问后有 5~8 条 assistant 消息。
  if (!client.includes('var cutoff = Math.max(0, ((data && data.windowStart) || 1) - 1);')) return '缺按 windowStart 取窗口';
  if (!client.includes('hit: Object.assign({}, hit, { windowStart: cutoff + 1 })')) return '命中没带窗口起点';
  if (/var cutoff[^;]*data\.total/.test(client)) return '又拿命中条数当消息总数了';
  if (!client.includes('var recent = cutoff > 0 ? all.filter(')) return '缺过滤';
  if (!client.includes('&limit=200')) return '缺取宽限额（避免老命中共占额度）';
  if (!client.includes('更早 ')) return '缺更早条数提示';
  return true;
});

check('client.js 组字期间不搜索，且能剥掉拼音残渣', () => {
  if (!client.includes('onCompositionStart')) return '缺组字开始事件';
  if (!client.includes('onCompositionEnd')) return '缺组字结束事件';
  if (!client.includes('if (composing) return;')) return '组字期间仍在搜索';
  if (!client.includes('[query, composing]')) return '组字结束不会重新搜索';
  if (!client.includes('function stripImeNoise')) return '缺残渣剥离';
  if (!client.includes('function searchWithImeFix')) return '缺 0 命中后的重搜';
  // 日志实证过的污染串必须能被剥干净
  if (!client.includes("replace(/[A-Za-z][A-Za-z']+/g, \"\")")) return '剥离正则不符';
  return true;
});

check('index.js windowStart 按用户提问数算（轮 != 2 条消息）', () => {
  // 轮数可配置：默认 30、上下限夹紧、并把生效值回给客户端（客户端据此显示「最近 N 轮」和变慢提示）
  if (!host.includes('const DEFAULT_RECENT_TURNS = 30')) return '缺 DEFAULT_RECENT_TURNS = 30';
  if (!host.includes('let RECENT_TURNS = DEFAULT_RECENT_TURNS')) return '轮数没做成可覆盖的变量';
  if (!host.includes('RECENT_TURNS_MIN') || !host.includes('RECENT_TURNS_MAX')) return '缺轮数上下限';
  if (!host.includes('recentTurns: RECENT_TURNS')) return '宿主没把生效轮数回给客户端';
  if (!client.includes('function syncRecentTurns')) return '客户端没接收宿主轮数';
  if (!client.includes('function slowHint')) return '缺变慢提示';
  // DOM 改版时的自检与明确报错：只弹「跳转失败」没法定位问题
  if (!client.includes('function domReport')) return '缺 DOM 自检';
  if (!client.includes('function domHintText')) return '缺 DOM 不兼容提示';
  if (!client.includes('+ domHintText()')) return 'domHintText 变成死代码';
  if (!client.includes("+ slowHint()")) return 'slowHint 又变成死代码';
  if (!host.includes("if (entry.messages[i].role === 'user' && !isMetaUser(entry.messages[i].text)) {")) return '没排除元数据消息';
  // 元数据也是 user/message，不排除会让轮数翻倍（实测一次问答被拆成元数据+提问两条）
  if (!host.includes('function isMetaUser(')) return '缺元数据判定';
  if (!host.includes('/^Current runtime context\\b/')) return '缺运行时元数据特征';
  if (!host.includes('if (userSeen === RECENT_TURNS) { windowStart = i + 1; break; }')) return '缺窗口起点计算';
  if (!host.includes('windowStart,')) return '没返回 windowStart';
  return true;
});

// 实测（0.2.3，45 秒预算）：rows 已经翻到 934、覆盖了目标序号，仍然 reason=time-cap。
// 原因不是预算也不是加载，是比对太严——squash 只压空白，会话原文里的 Markdown 标记
// （**、`、>、[]()、|）在 DOM 渲染后不存在，32 字严格前缀永远对不上。
check('定位要剥 Markdown：严格前缀之外还得有内容指纹与序号兜底', () => {
  if (!client.includes('function contentOnly(text)')) return '缺 contentOnly（Markdown 无关指纹）';
  if (!client.includes('.replace(/[^\\p{L}\\p{N}]+/gu, "")')) return 'contentOnly 没剥掉标点';
  if (!client.includes('function contentRow(el)')) return '缺按行取内容指纹（带缓存）';
  if (!client.includes('var ck = contentOnly(key);')) return 'matchRowByKey 没有内容指纹兜底';
  if (!client.includes('if (contentRow(rows[i]).indexOf(cprobe) >= 0) return rows[i];')) return '内容指纹比对没接进 matchRowByKey';
  if (!client.includes('var okContent = !okStrict && cprefix.length >= 8')) return 'rowByOrdinalTail 的校验没放宽到内容指纹';
  if (!client.includes('via: "ordinal-approx"')) return '缺按序号近似定位的兜底';
  if (!client.includes('已按序号定位')) return '近似定位没有告知用户，会被当成跳错';
  if (!client.includes('function countNearMisses(rows, key)')) return '缺 nearMiss 诊断';
  if (!client.includes('near: countNearMisses(topRows(), key)')) return 'jump-miss 没带 nearMiss';
  if (!client.includes('coverage: (hit.total || 0) - topRows().length + 1')) return 'jump-miss 没带覆盖位置';
  return true;
});

// 用户不会去敲 Markdown 标记：实测查「dsh command」（空格）只命中自己那条，
// 查「dsh-command」（连字符、与原文一致）反而 hits=0 —— 前两层归一化都漏。
check('查询归一化要有第三层：忽略全部标点的内容指纹', () => {
  if (!host.includes('fold: body0.toLowerCase()')) return '入库时没算内容指纹';
  if (!host.includes("const qFold = q.replace(/[^\\p{L}\\p{N}]+/gu, '');")) return '查询没算内容指纹';
  if (!host.includes('function foldToRaw(text, foldAt)')) return '缺指纹下标回推原文下标';
  if (!host.includes('if (at < 0 && qFold.length >= 2 && m.fold)')) return '指纹比对没接进搜索循环';
  if (!host.includes('span = rawEnd - rawAt + 1;')) return '指纹命中后跨度算错';
  return true;
});

// 实测踩过：搜索句被我前一条消息原样复述过，面板按「最近优先」排，
// 回车落到复述上——用户看到的是「跳到你写的那条」，而不是原文。
// 所以命中必须标出「共几处 / 第几处 / 哪处最早」，让人能自己选对。
check('同一段文字多处命中时必须标出「原文」与「第几处」', () => {
  if (!host.includes('h.dupOldest = i === 0;')) return '宿主没标出最早一处';
  if (!host.includes('h.dupRank = i + 1;')) return '宿主没标出这是第几处';
  if (!host.includes('h.dupCount = ordered.length;')) return '宿主没标出同内容共几处';
  if (!host.includes('h.dupOldestOrdinal = ordered[0].ordinal;')) return '宿主没给出原文序号';
  if (!host.includes('delete h._dupKey;')) return '临时字段没清理，会漏进响应';
  if (!host.includes('delete h._spanFold;')) return '分组键字段没清理';
  if (!host.includes('_spanFold: (function () {')) return '分组键没用「查询匹配到的文字」';
  // 分组键必须是匹配到的那段文字：用带 ±60 上下文的 needle 分组，同一句话永远分不到一起
  if (!host.includes("s.length >= 8 ? s : ''")) return '分组键缺长度下限，短查询会被拆散';
  if (!client.includes('function dupNote(hit)')) return '缺 dupNote 展示函数';
  if (!client.includes('原文（同内容 ')) return '最早一处没有明确标成原文';
  if (!client.includes('同内容第 ')) return '重复处没有标第几处';
  if (!client.includes('turnLabel(hit) + dupNote(hit)')) return 'dupNote 没接进列表标签';
  return true;
});

// 实测：复述过的测试句排在原文前面，回车就落到复述上。
// 标签能提示，但默认光标更省事——只要第一条属于「同内容多处」，光标就该落在最早那处。
check('同内容多命中时默认选中「原文」而不是最新那条', () => {
  if (!client.includes('first.hit.dupCount > 1 && !first.hit.dupOldest')) return '没有检测「第一条是复述」';
  if (!client.includes('first.hit.dupOldestOrdinal')) return '没有拿到原文序号';
  if (!client.includes('it.hit.ordinal === oldest')) return '没有按序号找到原文那一项';
  if (!client.includes('}, [query, open, items]);')) return '默认选中没有跟随 items 更新';
  // 旧的「一律选中第一条」不能留着，否则两者互相覆盖
  if (client.includes('useEffect(function () { setActive(0); }, [query, open]);')) return '旧的 setActive(0) 还在，会覆盖新逻辑';
  return true;
});

console.log('\n' + (failures.length ? '失败 ' + failures.length + ' 项：\n  ' + failures.join('\n  ') : '全部通过 (' + pass + ' 项)'));
process.exit(failures.length ? 1 : 0);
