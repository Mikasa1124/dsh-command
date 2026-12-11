/**
 * Host half of dsh-command.
 *
 * 只做三件事，全部只读本地文件，不碰网络、不碰凭据：
 * - GET  /api/dsh-command.sessions  列出会话（标题取首条用户消息，带缓存）
 * - GET  /api/dsh-command.export    把某个会话导成 Markdown
 * - POST /api/dsh-command.diag      客户端黑匣子（写 ~/.dsh/dsh-command-diag.log）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

// 宿主需要平台注入 connection 才能注册路由
export const inject = ['connection'];

const SESSIONS_ROUTE = '/api/dsh-command.sessions';
const SEARCH_ROUTE = '/api/dsh-command.search';
const EXPORT_ROUTE = '/api/dsh-command.export';
const DIAG_ROUTE = '/api/dsh-command.diag';
const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

// 标题只需要文件开头一点点内容，别把 3MB 的会话整份解压
const TITLE_SCAN_BYTES = 512 * 1024;
const TITLE_MAX_CHARS = 90;
/** 只跳最近这么多轮。「轮」= 用户提问数：一次提问后常跟着 5~8 条 assistant
 *  消息（思考/工具叙述/正式回复分开记），按消息条数算窗口会小得离谱。 */
const DEFAULT_RECENT_TURNS = 30;
const RECENT_TURNS_MIN = 5;
const RECENT_TURNS_MAX = 200;
// 可由 profile 的 cordis.patch.yml 覆盖：
//   - id: dsh-command
//     name: 'dsh-command'
//     config: { recentTurns: 60 }
// 轮数越大，搜索窗口越宽、跳转要翻的「加载更早」越多，落地越慢。
let RECENT_TURNS = DEFAULT_RECENT_TURNS;

/** 搜索时单次解析的预算：会话文件常有 10MB，4MB 一次要读三轮，
 *  而最近的消息在文件末尾，最后才进索引——搜最近的内容会误报「没有」。 */
const SEARCH_BUDGET = 32 * 1024 * 1024;

/** 导出条数上限（数的是对话条数，不是 zstd 帧数）：一个会话一万条以上就该分段导出了。 */
const EXPORT_MAX_FRAMES = 20000;
/** 诊断日志轮转阈值：超过就转存一份，只保留一个备份。 */
const DIAG_MAX_BYTES = 512 * 1024;

const titleCache = new Map();

function sessionsRoot() {
  return path.join(os.homedir(), '.dsh', 'sessions');
}

/** 关键词长度上限：再长的查询串只会拖慢逐条比对，没有任何检索价值。 */
const Q_MAX_CHARS = 200;

/** 查询串清洗：去空白、截断、避免控制字符进入正则/日志。 */
function clampQ(value) {
  return String(value || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, Q_MAX_CHARS);
}

/** 下载文件名清洗：引号/换行会把 header 拆坏。 */
function safeFileName(value) {
  return String(value || 'session').replace(/[^0-9A-Za-z._-]+/g, '_').slice(0, 60) || 'session';
}

function frameStarts(buf, limit) {
  const starts = [];
  const end = Math.min(buf.length - 4, limit || buf.length);
  for (let i = 0; i <= end; i += 1) {
    if (
      buf[i] === ZSTD_MAGIC[0] && buf[i + 1] === ZSTD_MAGIC[1]
      && buf[i + 2] === ZSTD_MAGIC[2] && buf[i + 3] === ZSTD_MAGIC[3]
    ) starts.push(i);
  }
  return starts;
}

/** 逐帧解压；返回 { text, complete }，遇到没写完的尾帧就停。 */
function decodeAll(buf, byteLimit) {
  const starts = frameStarts(buf);
  const chunks = [];
  let complete = true;
  for (let k = 0; k < starts.length; k += 1) {
    const start = starts[k];
    const end = k + 1 < starts.length ? starts[k + 1] : buf.length;
    let text;
    try {
      text = zlib.zstdDecompressSync(buf.subarray(start, end)).toString('utf8');
    } catch {
      complete = false;
      break;
    }
    chunks.push(text);
    if (byteLimit && chunks.reduce((n, c) => n + c.length, 0) >= byteLimit) break;
  }
  return { text: chunks.join(''), complete };
}

function firstStringDeep(value, depth) {
  if (depth > 5 || value == null) return null;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const s = firstStringDeep(item, depth + 1);
      if (s) return s;
    }
    return null;
  }
  if (typeof value === 'object') {
    for (const key of ['text', 'content', 'prompt', 'message', 'value', 'body']) {
      if (key in value) {
        const s = firstStringDeep(value[key], depth + 1);
        if (s) return s;
      }
    }
    for (const key of Object.keys(value)) {
      const s = firstStringDeep(value[key], depth + 1);
      if (s) return s;
    }
  }
  return null;
}

function cleanTitle(text) {
  const oneLine = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!oneLine) return '';
  return oneLine.length > TITLE_MAX_CHARS ? oneLine.slice(0, TITLE_MAX_CHARS) + '…' : oneLine;
}

/** 明显不是「人写的话」的开头：附件引用、注入的运行时上下文、系统提示尾巴。 */
function looksBoilerplate(text) {
  const t = String(text || '').trim();
  if (!t) return true;
  if (/^@\S+$/.test(t)) return true;
  if (/^</.test(t)) return true; // <system-reminder> / <environment> 这类注入块
  if (/^Current runtime context/i.test(t)) return true;
  if (/^This snapshot supersedes/i.test(t)) return true;
  if (/^\[system\]/i.test(t)) return true;
  if (/^Time sampled while/i.test(t)) return true;
  if (/^(Browser time zone|Elapsed since)/i.test(t)) return true;
  if (/^#{1,6}\s/.test(t)) return true; // Markdown 标题开头的多半是粘贴进去的文档
  return false;
}

/**
 * 从 jsonl 事件流里挑标题：优先「第一条像人话的用户消息」，
 * 都不像人话时退回最长的一条，再不行用任意事件的文本。
 */
function titleFromEvents(text) {
  const userCandidates = [];
  let fallback = '';
  for (const line of text.split('\n')) {
    if (!line) continue;
    let evt;
    try {
      evt = JSON.parse(line);
    } catch {
      continue;
    }
    const type = String(evt.type || evt.kind || '');
    const payload = evt.data || evt.payload || evt;
    const str = firstStringDeep(payload, 0);
    if (!str) continue;
    if (/user|human|prompt/i.test(type)) {
      const t = cleanTitle(str);
      if (t) {
        userCandidates.push(t);
        if (userCandidates.length >= 8) break;
      }
      continue;
    }
    if (!fallback) fallback = cleanTitle(str);
  }
  const human = userCandidates.find((t) => !looksBoilerplate(t) && t.length >= 4);
  if (human) return human;
  if (userCandidates.length) {
    return userCandidates.reduce((best, cur) => (cur.length > best.length ? cur : best), userCandidates[0]);
  }
  return fallback;
}

/** 会话目录名是路径编码：`--C-Users-lai.zx-Documents-proj--` → `C:/Users/lai.zx/Documents/proj`。 */
function decodeProject(name) {
  const trimmed = String(name || '').replace(/^--/, '').replace(/--$/, '');
  const drive = /^([A-Za-z])-(.*)$/.exec(trimmed);
  if (drive) return drive[1] + ':/' + drive[2].replace(/-/g, '/');
  return trimmed.replace(/-/g, '/');
}

function sessionTitle(file, stat) {
  const hit = titleCache.get(file);
  if (hit && hit.size === stat.size && hit.mtimeMs === stat.mtimeMs) return hit.title;

  let title = '';
  try {
    const buf = fs.readFileSync(file);
    const head = buf.length > TITLE_SCAN_BYTES ? buf.subarray(0, TITLE_SCAN_BYTES) : buf;
    const { text } = decodeAll(head, TITLE_SCAN_BYTES);
    title = titleFromEvents(text) || '（空会话）';
  } catch {
    title = '（读不出来）';
  }
  titleCache.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, title });
  return title;
}

function listSessions() {
  const root = sessionsRoot();
  const out = [];
  let projects = [];
  try {
    projects = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory());
  } catch {
    return out;
  }
  for (const project of projects) {
    const projectDir = path.join(root, project.name);
    let sessions = [];
    try {
      sessions = fs.readdirSync(projectDir, { withFileTypes: true }).filter((e) => e.isDirectory());
    } catch {
      continue;
    }
    for (const session of sessions) {
      const file = path.join(projectDir, session.name, 'session.v4.jsonl.zstd');
      let stat;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      out.push({
        id: session.name,
        project: decodeProject(project.name),
        title: sessionTitle(file, stat),
        updatedAt: stat.mtimeMs,
        bytes: stat.size,
      });
    }
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
}

/** 会话 → Markdown。只保留对话正文，工具调用一律略过。 */
/** 在 Markdown 正文里把关键词加粗（大小写无关，每段最多 40 处，避免长文本炸开）。 */
function highlightMatches(text, query) {
  const q = String(query || "").trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  let out = "";
  let from = 0;
  let hits = 0;
  while (hits < 40) {
    const at = lower.indexOf(needle, from);
    if (at < 0) break;
    out += text.slice(from, at) + "**" + text.slice(at, at + q.length) + "**";
    from = at + q.length;
    hits += 1;
  }
  return out + text.slice(from);
}

// —— 当前会话的全文索引 ——
// 只索引「一个」会话：界面上跳不到别的会话，索引别的只是白烧 CPU。
// 长会话解压后能有 24MB，所以按帧推进，绝不一次性解完。
const sessionIndex = new Map(); // file -> { size, mtimeMs, sessionId, messages, nextByte, done }
// 以前是 4000：实测 2841 条消息里有 152 条超过 4000 字（最长 27450），
// 被砍掉的正文合计 33 万字——那些内容永远搜不到。文本本来就在内存里，截断省不下什么。
const MSG_MAX_CHARS = 200000;

/** 取一条消息的可搜索正文。assistant/message 的 data 形如
 *  { turn, step, message: { role, content: [ {type:'reasoning'|'text'|...} ] }, usage, stream }。
 *  必须优先取可见的 text 块：直接 firstStringDeep 会拿到第一条 reasoning（英文思考），
 *  结果「搜中文回答搜不到、搜英文思考反而能中」。 */
function extractMessageText(payload) {
  const bags = [];
  if (payload && payload.message) bags.push(payload.message.content);
  if (payload && Array.isArray(payload.content)) bags.push(payload.content);
  for (const bag of bags) {
    if (!Array.isArray(bag)) continue;
    const visible = bag.filter((b) => b && b.type === 'text' && typeof b.text === 'string' && b.text.trim());
    if (visible.length) return visible.map((b) => b.text).join('\n');
  }
  for (const bag of bags) {
    if (!Array.isArray(bag)) continue;
    const any = bag.filter((b) => b && typeof b.text === 'string' && b.text.trim());
    if (any.length) return any.map((b) => b.text).join('\n');
  }
  return firstStringDeep(payload, 0);
}

function roleOfEvent(type) {
  if (!type) return null;
  if (/user|human|prompt/i.test(type)) return "user";
  if (/assistant|model|answer|reply/i.test(type)) return "assistant";
  return null;
}

/** 每次最多读这么多字节日志：按游标一帧一帧往下吃，不必把整个会话读进内存。 */
const READ_WINDOW_MIN = 4 * 1024 * 1024;
/** 单帧超过窗口时的上限（正常一帧几十 KB，这里只是防死锁）。 */
const READ_WINDOW_MAX = 64 * 1024 * 1024;
/** 索引表只留最近若干个会话，避免一天下来把所有会话都囤在内存里。 */
const INDEX_KEEP = 3;

function readFrom(file, from, maxBytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.max(0, Math.min(size - from, maxBytes || READ_WINDOW_MIN));
    if (len <= 0) return Buffer.alloc(0);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, from);
    return buf;
  } finally {
    fs.closeSync(fd);
  }
}

function pushMessages(entry, text, fallbackTime) {
  for (const line of text.split('\n')) {
    if (!line) continue;
    let evt;
    try { evt = JSON.parse(line); } catch { continue; }
    const role = roleOfEvent(String(evt.type || evt.kind || ''));
    if (!role) continue;
    const payload = evt.data || evt.payload || evt;
    const body = extractMessageText(payload);
    if (!body) continue;
    const trimmed = String(body).trim();
    if (!trimmed) continue;
    const body0 = trimmed.length > MSG_MAX_CHARS ? trimmed.slice(0, MSG_MAX_CHARS) : trimmed;
    entry.messages.push({
      role,
      text: body0,
      lower: body0.toLowerCase(),
      // 去空白小写串：跨空格/换行的查询也能对上（原文没有空格，用户输入常带空格）
      flat: body0.replace(/\s+/g, '').toLowerCase(),
      // 只保留字母/数字/CJK 的「内容指纹」：用户不会去敲 Markdown 标记，
      // 而原文里有 **、`、：、[]()——实测「dsh-command」这种连字符词，
      // 严格比对和压空白比对都会漏，必须再有一层忽略全部标点的比对。
      fold: body0.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''),
      time: typeof evt.time === 'number' ? evt.time : fallbackTime,
    });
  }
}

/** 从游标往后吃掉 budget 个解压字符，剩下的下一轮继续。 */
function advanceSession(item, budget) {
  let entry = sessionIndex.get(item.file);

  if (entry) {
    const grew = item.stat.size > entry.size;
    const sameSizeNewMtime = item.stat.size === entry.size && item.stat.mtimeMs !== entry.mtimeMs;
    if (sameSizeNewMtime || item.stat.size < entry.size) {
      // 等长但内容变了 = 被重写；变小 = 被截断或换文件。这两种只能重建。
      entry = null;
    } else if (grew) {
      // 追加写入：zstd 是一帧接一帧往后接的，游标继续有效。
      // 以前这里直接重建，导致「会话一边写、索引一边从头再来」，永远索引不完。
      entry.size = item.stat.size;
      entry.mtimeMs = item.stat.mtimeMs;
      entry.done = false;
    }
  }

  if (!entry) {
    entry = {
      file: item.file,
      size: item.stat.size,
      mtimeMs: item.stat.mtimeMs,
      sessionId: item.sessionId,
      messages: [],
      nextByte: 0,
      done: false,
      window: READ_WINDOW_MIN,
    };
    sessionIndex.set(item.file, entry);
  } else {
    // 更新 LRU 顺序（Map 保持插入序）
    sessionIndex.delete(item.file);
    sessionIndex.set(item.file, entry);
    entry.mtimeMs = item.stat.mtimeMs;
  }
  while (sessionIndex.size > INDEX_KEEP) {
    const oldest = sessionIndex.keys().next().value;
    sessionIndex.delete(oldest);
  }

  if (entry.done) return entry;

  const cursorBefore = entry.nextByte;
  let buf;
  try { buf = readFrom(item.file, entry.nextByte, entry.window); } catch { entry.done = true; return entry; }
  const starts = frameStarts(buf);
  if (!starts.length) {
    if (buf.length === 0) entry.done = true;
    return entry;
  }

  let consumed = 0;
  let k = 0;
  for (; k < starts.length; k += 1) {
    const start = starts[k];
    const end = k + 1 < starts.length ? starts[k + 1] : buf.length;
    let text;
    try { text = zlib.zstdDecompressSync(buf.subarray(start, end)).toString('utf8'); } catch { break; }
    consumed += text.length;
    pushMessages(entry, text, item.stat.mtimeMs);
    entry.nextByte += end - start;
    if (consumed >= budget) { k += 1; break; }
  }

  // 窗口用完却一个字都没吃下去：说明单帧比窗口大，翻倍再来
  if (entry.nextByte === cursorBefore && buf.length >= entry.window && entry.window < READ_WINDOW_MAX) {
    entry.window = Math.min(entry.window * 2, READ_WINDOW_MAX);
    return entry;
  }
  if (entry.nextByte > cursorBefore) entry.window = READ_WINDOW_MIN;

  if (k >= starts.length && entry.nextByte >= item.stat.size) entry.done = true;
  return entry;
}

function findSessionFile(sessionId) {
  const safe = String(sessionId || '').replace(/[^A-Za-z0-9._-]/g, '');
  if (!safe) return null;
  for (const item of listSessionFiles()) {
    if (item.sessionId === safe) return item;
  }
  return null;
}

/** 在指定会话里搜正文；不给 sessionId 时退回「最近写入的那个会话」。 */
/** 所有会话文件（只 readdir + stat，不读内容）。 */
function listSessionFiles() {
  const root = sessionsRoot();
  const out = [];
  let projects = [];
  try { projects = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch { return out; }
  for (const project of projects) {
    const dir = path.join(root, project.name);
    let sessions = [];
    try { sessions = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch { continue; }
    for (const session of sessions) {
      const file = path.join(dir, session.name, 'session.v4.jsonl.zstd');
      let stat;
      try { stat = fs.statSync(file); } catch { continue; }
      out.push({ file, sessionId: session.name, project: project.name, stat });
    }
  }
  out.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  return out;
}

/** 标题比较：客户端只能看到被截断的侧栏标题，所以只比前 12 个「压扁」字符。 */
function squashTitle(value) {
  return String(value || '').replace(/[^0-9A-Za-z\u4e00-\u9fa5]+/g, '').toLowerCase();
}

function titlesAgree(expected, actual) {
  const a = squashTitle(expected);
  const b = squashTitle(actual);
  if (!a || !b) return true; // 任一侧没给标题，不做判断
  const probe = a.slice(0, 12);
  return b.indexOf(probe) >= 0 || a.indexOf(b.slice(0, 12)) >= 0;
}

/** 运行时元数据也是 user/message，不能算作一轮对话的开头。
 *  实测这些消息会让轮数翻倍：一次真实问答被拆成「元数据 + 提问」两个 user 消息。 */
function isMetaUser(text) {
  const t = String(text || "").trimStart();
  if (/^Current runtime context\b/.test(t)) return true;
  if (/^Time sampled while preparing turn\b/.test(t)) return true;
  if (/^Image "[^"]+" \(sha256:/.test(t)) return true;
  // 上下文压缩时 DSH 会把摘要作为一条 user/message 插进记录，它不是用户的提问
  if (/^This is an automatically generated checkpoint\b/.test(t)) return true;
  return false;
}

/** 去空白串上的下标 → 原串下标。取片段要用原文，不能用在 flat 上算出来的位置。 */
function flatToRaw(text, flatAt) {
  let seen = -1;
  for (let i = 0; i < text.length; i += 1) {
    if (/\s/.test(text[i])) continue;
    seen += 1;
    if (seen === flatAt) return i;
  }
  return -1;
}

/** 内容指纹串上的下标 → 原串下标（同理，只为了从原文里切片段）。 */
function foldToRaw(text, foldAt) {
  let seen = -1;
  for (let i = 0; i < text.length; i += 1) {
    if (!/[\p{L}\p{N}]/u.test(text[i])) continue;
    seen += 1;
    if (seen === foldAt) return i;
  }
  return -1;
}

function searchSession(sessionId, query, limit, budget, expectedTitle) {
  const q = clampQ(query).toLowerCase();
  if (!q) return { hits: [], total: 0, indexed: 0, done: true };

  const asked = String(sessionId || "").trim();
  const matched = asked ? findSessionFile(asked) : null;
  // 明确指定了会话却找不到：直接返回「没有这个会话」，
  // 绝不能退到「最近的那个会话」——那样会把别的会话的命中当成当前会话的。
  if (asked && !matched) return { hits: [], total: 0, indexed: 0, done: true, sessionMissing: true, asked };
  const item = matched || listSessionFiles()[0];
  if (!item) return { hits: [], total: 0, indexed: 0, done: true, sessionMissing: !!asked };

  // 客户端「以为是这个会话」但实际不是：说明 DOM 判定错了，明确报出来
  const actualTitle = item.title || sessionTitle(item.file, item.stat);
  if (expectedTitle && !titlesAgree(expectedTitle, actualTitle)) {
    return {
      hits: [],
      total: 0,
      indexed: 0,
      done: true,
      sessionMismatch: true,
      expectedTitle: String(expectedTitle).slice(0, 80),
      actualTitle: String(actualTitle).slice(0, 80),
      sessionId: item.id,
    };
  }

  // 单次请求内尽量读到末尾：最近的消息在文件末尾，没读到就等于「搜不到最近的内容」。
  const readStart = Date.now();
  let entry = advanceSession(item, budget == null ? 4 * 1024 * 1024 : budget);
  while (!entry.done && Date.now() - readStart < 1500) {
    entry = advanceSession(item, 32 * 1024 * 1024);
  }
  const max = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const total = entry.messages.length;
  const hits = [];
  // 查询也去掉空白：空格/换行差异不该影响命中
  const qFlat = q.replace(/\s+/g, '');
  // 第三层：连标点一起忽略。用户不会敲 **、`、：、[]()，
  // 而「dsh-command vs dsh command」这种差异前两层都过不去（实测 hits=0）。
  const qFold = q.replace(/[^\p{L}\p{N}]+/gu, '');
  for (let i = 0; i < entry.messages.length; i += 1) {
    const m = entry.messages[i];
    let at = m.lower.indexOf(q);
    let span = q.length;
    if (at < 0 && qFlat && m.flat) {
      const flatAt = m.flat.indexOf(qFlat);
      if (flatAt >= 0) {
        at = flatToRaw(m.text, flatAt);
        if (at < 0) continue;
        span = qFlat.length;   // 原文里可能夹着空白，跨度按 flat 长度回推
      }
    }
    // 单字查询走指纹层会命中一切，至少两个字才算「宽松匹配」
    if (at < 0 && qFold.length >= 2 && m.fold) {
      const foldAt = m.fold.indexOf(qFold);
      if (foldAt >= 0) {
        const rawAt = foldToRaw(m.text, foldAt);
        const rawEnd = foldToRaw(m.text, foldAt + qFold.length - 1);
        if (rawAt >= 0 && rawEnd >= rawAt) {
          at = rawAt;
          span = rawEnd - rawAt + 1;
        }
      }
    }
    if (at < 0) continue;
    const NEEDLE_SPAN = 60; // 前后各 60 字符：短针孔会在别处重复命中
    const from = Math.max(0, at - NEEDLE_SPAN);
    const to = Math.min(m.text.length, at + span + NEEDLE_SPAN);
    hits.push({
      sessionId: entry.sessionId,
      ordinal: i + 1,
      total,
      role: m.role,
      time: m.time,
      snippet: (from > 0 ? '…' : '') + m.text.slice(from, to).replace(/\s+/g, ' ') + (to < m.text.length ? '…' : ''),
      needle: m.text.slice(from, to).replace(/\s+/g, ' ').trim(),
      // 分组键必须是「查询实际匹配到的那段文字」，不能用带 ±60 上下文的 needle：
      // 同一句话在不同消息里前后文不同，用 needle 分组永远分不到一起（实测 3 处各算 1 处）。
      // 太短的查询（2~3 字）几乎每条消息都含，分组只会造成噪音，所以要求 ≥8 个内容字符。
      _spanFold: (function () {
        const s = m.text.slice(at, at + span).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
        return s.length >= 8 ? s : '';
      })(),
    });
  }
  // 越近的越相关，但都带着序号，跳转靠它
  hits.sort((a, b) => b.ordinal - a.ordinal);
  // 同一段文字在会话里可能出现多次（我引用了原文、会话压缩摘要复述了它）。
  // 面板若只按「最近优先」排，用户回车就会落到最后一次复述上，而不是原文。
  // 这里给每条命中标出「同内容共有几处、这是第几处、哪一处最早」，让他能选。
  {
    const groups = new Map();
    for (const h of hits) {
      const k = h._spanFold || '';
      h._dupKey = k;
      if (!k) continue;
      const g = groups.get(k) || [];
      g.push(h);
      groups.set(k, g);
    }
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      // 组内按序号升序：第一个是最早出现的，也就是「原文」
      const ordered = g.slice().sort((a, b) => a.ordinal - b.ordinal);
      ordered.forEach((h, i) => {
        h.dupCount = ordered.length;
        h.dupRank = i + 1;
        h.dupOldest = i === 0;
        h.dupOldestOrdinal = ordered[0].ordinal;
        h.dupOrdinals = ordered.map((x) => x.ordinal);
      });
    }
    for (const h of hits) { delete h._dupKey; delete h._spanFold; }
  }
  // 从末尾往前数第 RECENT_TURNS 个 user 消息，窗口就从它开始
  let userSeen = 0;
  let windowStart = 1;
  for (let i = entry.messages.length - 1; i >= 0; i -= 1) {
    if (entry.messages[i].role === 'user' && !isMetaUser(entry.messages[i].text)) {
      userSeen += 1;
      if (userSeen === RECENT_TURNS) { windowStart = i + 1; break; }
    }
  }
  // 「轮」才是人说话的计量单位：一轮 = 1 条真实提问 + 它后面的所有回复分片。
  // 但 DOM 是一行一条消息，序号（条）仍是定位依据，所以两边都算，界面显示轮、跳转用条。
  const turnNo = new Array(entry.messages.length + 2).fill(0);
  const segNo = new Array(entry.messages.length + 2).fill(0);
  let tn = 0;
  let seg = 0;
  for (let i = Math.max(0, windowStart - 1); i < entry.messages.length; i += 1) {
    const m = entry.messages[i];
    if (m.role === 'user' && !isMetaUser(m.text)) { tn += 1; seg = 1; } else { seg += 1; }
    turnNo[i + 1] = tn;
    segNo[i + 1] = seg;
  }
  const turnCount = tn || userSeen;
  // 全会话一共有多少「轮」（真实提问数）。DOM 的行带 data-chat-turn，是**绝对轮次**，
  // 所以跳转必须给出绝对轮次才能对上；只给窗口内第几轮，客户端无从换算。
  let turnTotal = 0;
  for (let i = 0; i < entry.messages.length; i += 1) {
    const m = entry.messages[i];
    if (m.role === 'user' && !isMetaUser(m.text)) turnTotal += 1;
  }
  for (const h of hits) {
    h.turn = turnNo[h.ordinal] || 0;
    h.seg = segNo[h.ordinal] || 0;
    h.turnCount = turnCount;
    // 窗口内第 turn 轮 → 绝对第几轮（DOM 里 data-chat-turn 用的就是这个编号）
    h.turnAbs = h.turn > 0 && turnTotal > 0 ? turnTotal - turnCount + h.turn : 0;
  }
  return {
    hits: hits.slice(0, max),
    total: hits.length,
    indexed: total,
    done: entry.done,
    sessionId: entry.sessionId,
    windowStart,
    turns: userSeen,
    turnCount,
    turnTotal,
    recentTurns: RECENT_TURNS,
    metaUsers: entry.messages.filter((m) => m.role === 'user' && isMetaUser(m.text)).length,
  };
}

function exportMarkdown(id, query) {
  const safeId = String(id || '').replace(/[^A-Za-z0-9._-]/g, '');
  if (!safeId) throw new Error('bad session id');
  const root = sessionsRoot();
  let file = null;
  let project = '';
  for (const p of fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const candidate = path.join(root, p.name, safeId, 'session.v4.jsonl.zstd');
    if (fs.existsSync(candidate)) {
      file = candidate;
      project = p.name;
      break;
    }
  }
  if (!file) throw new Error('session not found');

  const buf = fs.readFileSync(file);
  const { text } = decodeAll(buf);
  const lines = ['# 会话导出', '', `- 会话 ID：\`${safeId}\``, `- 工作区：\`${decodeProject(project)}\``];
  const keyword = String(query || '').trim();
  if (keyword) lines.push(`- 关键词：\`${keyword}\`（正文里的命中已加粗）`);
  lines.push('');
  let turns = 0;
  for (const line of text.split('\n')) {
    if (!line) continue;
    let evt;
    try {
      evt = JSON.parse(line);
    } catch {
      continue;
    }
    const type = String(evt.type || evt.kind || '');
    const payload = evt.data || evt.payload || evt;
    const body = firstStringDeep(payload, 0);
    if (!body) continue;
    if (/user|human|prompt/i.test(type)) {
      lines.push('## 你', '', highlightMatches(body.trim(), query), '');
      turns += 1;
    } else if (/assistant/i.test(type)) {
      lines.push('## 助手', '', highlightMatches(body.trim(), query), '');
      turns += 1;
    }
    if (turns > EXPORT_MAX_FRAMES) {
      lines.push('', '---', '', '> 本会话超过 ' + EXPORT_MAX_FRAMES + ' 条，导出到此为止。全文请用宿主日志或分段导出。', '');
      break;
    }
  }
  if (turns === 0) lines.push('（没有解析出对话正文）');
  return { markdown: lines.join('\n'), id: safeId, project };
}

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function diagLog(entry) {
  // 日志会一直追加，这里按大小轮转：转存 .1，只留一份备份。
  try {
    const target = path.join(os.homedir(), '.dsh', 'dsh-command-diag.log');
    const stat = fs.existsSync(target) ? fs.statSync(target) : null;
    if (stat && stat.size > DIAG_MAX_BYTES) {
      fs.renameSync(target, target + '.1');
    }
  } catch { /* 轮转失败不影响记录 */ }
  diagAppend(entry);
}

function diagAppend(entry) {
  try {
    const dir = path.join(os.homedir(), '.dsh');
    fs.mkdirSync(dir, { recursive: true });
    let line = JSON.stringify(Object.assign({ at: new Date().toISOString() }, entry));
    if (line.length > 4000) line = line.slice(0, 4000) + '…';
    fs.appendFileSync(path.join(dir, 'dsh-command-diag.log'), line + '\n');
  } catch {
    /* 诊断日志永远不许影响主流程 */
  }
}

/**
 * 给离线自测用：apply() 之外把两个纯读函数暴露出来，
 * 这样不启动 DSH 也能验证「能不能从真实会话里读出标题」。
 */
export const __test = {
  flatToRaw,
  advanceSession,
  sessionIndex, listSessions, exportMarkdown, titleFromEvents, searchSession };

export function apply(ctx, config) {  diagLog({ ev: 'host-apply', pid: process.pid });
  // 配置只在启动时读一次：窗口轮数影响索引与跳转成本，热改容易被两头不同步。
  if (config && Number.isFinite(Number(config.recentTurns))) {
    const want = Math.round(Number(config.recentTurns));
    RECENT_TURNS = Math.min(Math.max(want, RECENT_TURNS_MIN), RECENT_TURNS_MAX);
    diagLog({ ev: 'host-config', recentTurns: RECENT_TURNS, requested: want, slow: RECENT_TURNS > 60 });
  }
  try {
    const connection = Reflect.get(ctx, 'connection');
    if (!connection || !connection.fetch || typeof connection.fetch.register !== 'function') {
      diagLog({ ev: 'host-skip', why: 'no connection service' });
      return;
    }

    connection.fetch.register({
      path: SESSIONS_ROUTE,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => {
        try {
          const sessions = listSessions();
          return jsonResponse({ sessions, scannedAt: Date.now(), count: sessions.length });
        } catch (err) {
          return jsonResponse({ error: String((err && err.message) || err) }, 500);
        }
      },
    });

    connection.fetch.register({
      path: SEARCH_ROUTE,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const url = new URL(request.url, 'http://localhost');
          const started = Date.now();
          const result = searchSession(
            url.searchParams.get('session') || '',
            clampQ(url.searchParams.get('q')),
            url.searchParams.get('limit') || 30,
            SEARCH_BUDGET,
            url.searchParams.get('t') || '',
          );
          return jsonResponse({ ...result, ms: Date.now() - started });
        } catch (err) {
          return jsonResponse({ error: String((err && err.message) || err) }, 500);
        }
      },
    });

    connection.fetch.register({
      path: EXPORT_ROUTE,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const url = new URL(request.url, 'http://localhost');
          const q = clampQ(url.searchParams.get('q'));
          const { markdown, id } = exportMarkdown(url.searchParams.get('id'), q);
          return new Response(markdown, {
            headers: {
              'content-type': 'text/markdown; charset=utf-8',
              'content-disposition': `attachment; filename="${safeFileName(id)}.md"`,
              'cache-control': 'no-store',
            },
          });
        } catch (err) {
          return jsonResponse({ error: String((err && err.message) || err) }, 404);
        }
      },
    });

    connection.fetch.register({
      path: DIAG_ROUTE,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          diagLog(await request.json());
        } catch (err) {
          diagLog({ ev: 'diag-bad-json', err: String((err && err.message) || err) });
        }
        return jsonResponse({ ok: true });
      },
    });

    diagLog({ ev: 'host-routes-ready' });

  } catch (err) {
    console.warn('[dsh-command] host apply failed:', err);
    diagLog({ ev: 'host-apply-error', err: String((err && err.message) || err) });
  }
}
