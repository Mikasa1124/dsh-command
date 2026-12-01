// 纯函数：匹配与排序。客户端构建时会把这文件原样内联进 client.js，
// 所以这里不许 require 任何东西，也不许出现默认导出。

const KIND_WEIGHT = { command: 240, action: 160, session: 60 };

function normalize(input) {
  return String(input == null ? '' : input)
    .toLowerCase()
    .replace(/[\s\u3000]+/g, ' ')
    .replace(/^[>\s]+/, '')
    .replace(/^[@/]/, '')
    .trim();
}

function compact(input) {
  return normalize(input).replace(/[\s\-_./\\:：()（）[\]【】]+/g, '');
}

/** 子序列匹配：query 的字符按顺序出现在 target 里。返回分数，未命中返回 null。 */
function subsequenceScore(q, t) {
  let qi = 0;
  let score = 0;
  let run = 0;
  let lastIndex = -2;
  for (let ti = 0; ti < t.length && qi < q.length; ti += 1) {
    if (t[ti] !== q[qi]) { run = 0; continue; }
    // 连续命中加成，词边界命中加成
    run += 1;
    score += 10 + run * 6;
    if (ti === 0 || /[\s\-_./\\]/.test(t[ti - 1])) score += 18;
    if (ti === lastIndex + 1) score += 4;
    lastIndex = ti;
    qi += 1;
  }
  if (qi < q.length) return null;
  // 越短的目标越像用户想要的
  return score - Math.min(60, Math.max(0, t.length - q.length));
}

/** 单个字段打分：完全相等 > 前缀 > 子串 > 子序列。 */
function fieldScore(q, text) {
  if (!q) return 0;
  const t = normalize(text);
  if (!t) return null;
  const tc = compact(text);
  const qc = compact(q);
  if (t === q || tc === qc) return 1200;
  if (t.startsWith(q)) return 1000 - Math.min(120, t.length);
  if (tc.startsWith(qc)) return 960 - Math.min(120, tc.length);
  const idx = t.indexOf(q);
  if (idx >= 0) return 800 - Math.min(200, idx * 3) - Math.min(80, t.length - q.length);
  const idxc = tc.indexOf(qc);
  if (idxc >= 0) return 740 - Math.min(200, idxc * 3);
  return subsequenceScore(qc, tc);
}

/** 一条条目可能有 label / detail / aliases / keywords 多个可搜字段。 */
function itemScore(item, query) {
  const q = normalize(query);
  const base = KIND_WEIGHT[item.kind] || 0;
  if (!q) return base;
  const fields = [];
  if (item.label) fields.push([item.label, 1]);
  if (item.aliases) for (const a of item.aliases) fields.push([a, 0.82]);
  if (item.detail) fields.push([item.detail, 0.44]);
  if (item.keywords) for (const k of item.keywords) fields.push([k, 0.38]);
  let best = null;
  for (const [text, weight] of fields) {
    const s = fieldScore(q, text);
    if (s == null) continue;
    const v = s * weight;
    if (best == null || v > best) best = v;
  }
  if (best == null) return null;
  return best + base;
}

function rankItems(items, query, limit) {
  const q = normalize(query);
  const scored = [];
  for (let i = 0; i < items.length; i += 1) {
    const s = itemScore(items[i], q);
    if (s == null) continue;
    scored.push({ item: items[i], score: s, index: i });
  }
  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  const max = limit && limit > 0 ? limit : scored.length;
  return scored.slice(0, max).map((row) => row.item);
}

/** 给 UI 用：命中片段用 <mark> 之外的方式返回，这里只算区间，渲染交给客户端。 */
function matchRange(query, text) {
  const q = normalize(query);
  const t = String(text == null ? '' : text);
  if (!q) return null;
  const lower = t.toLowerCase();
  const direct = lower.indexOf(q);
  if (direct >= 0) return { start: direct, end: direct + q.length };

  // normalize 会把连续空白折成一个空格，拿折叠后的串去原文 indexOf 会漏掉
  // 「原文两个空格、查询一个空格」这种正常情况。
  // 这时把查询里的空白编成 \s+ 在原文上搜，拿到的才是真实偏移。
  const ESCAPE_RE = /[.*+?^${}()|[\]\\]/g;
  const escapeRe = (s) => s.replace(ESCAPE_RE, (m) => '\\' + m);
  const body = q.split(' ').filter(Boolean).map(escapeRe).join('\\s+');
  if (!body) return null;
  let re;
  try { re = new RegExp(body, 'i'); } catch { return null; }
  const m = re.exec(t);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

/**
 * 从一条消息里裁出命中前后各若干字的片段，两头用省略号标记。
 * 命中位置由调用方给出（避免重复做小写化）。
 */
function makeSnippet(text, at, length, pad) {
  const src = String(text == null ? '' : text).replace(/\s+/g, ' ');
  const room = pad == null ? 34 : pad;
  const start = Math.max(0, at - room);
  const end = Math.min(src.length, at + length + room);
  const head = start > 0 ? '…' : '';
  const tail = end < src.length ? '…' : '';
  return head + src.slice(start, end) + tail;
}

export { normalize, compact, fieldScore, itemScore, rankItems, matchRange, makeSnippet, KIND_WEIGHT };
