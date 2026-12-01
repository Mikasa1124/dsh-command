// core.js 边界测试：排序、空查询、乱码、超长、大小写、中文子序列。
import { rankItems, fieldScore, normalize, makeSnippet, matchRange } from './core.js';

const ACTIONS = [
  { id: 'a1', kind: 'action', label: '压缩上下文', aliases: ['ys', 'compact'] },
  { id: 'a2', kind: 'action', label: '清空上下文', aliases: ['qk', 'clear'] },
  { id: 'a3', kind: 'action', label: '切换模型', aliases: ['qh', 'model'] },
  { id: 'a4', kind: 'action', label: '复制工作区路径', aliases: ['fz', 'path'] },
  { id: 'c1', kind: 'command', label: '/plan', detail: '计划模式', aliases: ['plan'] },
  { id: 'c2', kind: 'command', label: '/goal', detail: '目标模式', aliases: ['goal'] },
];

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? '  ✓ ' : '  ✗ ') + name + (detail ? ' → ' + detail : ''));
}
const ids = (list) => list.map((x) => x.id).join(',');

// 空查询：按 kind 权重 → 命令(240) 在动作(160) 前面
check('空查询按 kind 权重排序', ids(rankItems(ACTIONS, '', 10)).startsWith('c1,c2'), ids(rankItems(ACTIONS, '', 10)));

// 完全匹配优先
check('中文前缀命中排第一', rankItems(ACTIONS, '压缩', 10)[0].id === 'a1', ids(rankItems(ACTIONS, '压缩', 10).slice(0, 2)));

// 拼音别名
check('拼音别名可用', rankItems(ACTIONS, 'ys', 10)[0].id === 'a1', ids(rankItems(ACTIONS, 'ys', 10).slice(0, 2)));

// 中文子序列
check('中文子序列可命中', rankItems(ACTIONS, '压上', 10).some((x) => x.id === 'a1'), ids(rankItems(ACTIONS, '压上', 10)));

// 英文子序列
check('英文子序列可命中', rankItems(ACTIONS, 'mdl', 10).some((x) => x.id === 'a3'), ids(rankItems(ACTIONS, 'mdl', 10)));

// 乱码不应命中
const junk = rankItems(ACTIONS, 'zzzqqq', 10);
check('乱码不命中', junk.length === 0, ids(junk));

// 斜杠命令：输入 /plan 与 plan 等价
check('/plan 与 plan 结果一致', ids(rankItems(ACTIONS, '/plan', 5)) === ids(rankItems(ACTIONS, 'plan', 5)), ids(rankItems(ACTIONS, '/plan', 5)));

// 大小写
check('大小写不敏感', rankItems(ACTIONS, 'MODEL', 5)[0].id === 'a3', ids(rankItems(ACTIONS, 'MODEL', 5).slice(0, 1)));

// 超长查询不抛异常
let longOk = true;
try { rankItems(ACTIONS, 'x'.repeat(5000), 5); } catch (err) { longOk = false; }
check('超长查询不抛异常', longOk);

// null / 数字 / emoji
let weirdOk = true;
try { rankItems(ACTIONS, null, 5); rankItems(ACTIONS, 123, 5); rankItems(ACTIONS, '🚀🔥', 5); } catch (err) { weirdOk = false; }
check('null/数字/emoji 输入不抛异常', weirdOk);

// limit 边界
check('limit=0 时返回全部（按实现语义）', rankItems(ACTIONS, '', 0).length === ACTIONS.length, String(rankItems(ACTIONS, '', 0).length));
check('limit=1 只返回 1 条', rankItems(ACTIONS, '', 1).length === 1);

// fieldScore 契约
check('fieldScore 空查询为 0', fieldScore('', 'anything') === 0);
check('fieldScore 未命中为 null', fieldScore('zzzqqq', '压缩上下文') === null, String(fieldScore('zzzqqq', '压缩上下文')));
check('完全相等得最高档', fieldScore('压缩上下文', '压缩上下文') === 1200);

// makeSnippet：命中在最前 / 最后
const s1 = makeSnippet('一二三四五六七八九十命中一二三四五六七八九十', 10, 2, 4);
check('makeSnippet 中间命中带两侧省略', s1.startsWith('…') && s1.endsWith('…'), s1);
const s2 = makeSnippet('命中一二三四五', 0, 2, 4);
check('makeSnippet 开头命中不补左侧省略', !s2.startsWith('…'), s2);

// matchRange：多空白导致的偏移
const mr = matchRange('插件  路线', '这里讲插件  路线图');
check('matchRange 命中区间落在原文里', mr && '这里讲插件  路线图'.slice(mr.start, mr.end) === '插件  路线', JSON.stringify(mr));

// normalize 的语义
check('normalize 去掉前导 > 与 /', normalize('> /压缩') === '压缩', normalize('> /压缩'));
check('normalize 压缩连续空白', normalize('a   b') === 'a b', normalize('a   b'));

const failed = results.filter((r) => !r.ok);
console.log('');
console.log(failed.length ? '失败 ' + failed.length + ' 项：\n  ' + failed.map((r) => r.name + ' → ' + r.detail).join('\n  ') : '全部通过 (' + results.length + ' 项)');
process.exit(failed.length ? 1 : 0);
