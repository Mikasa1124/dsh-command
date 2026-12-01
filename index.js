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

/**
 * 注意：宿主这半边必须是单文件。
 * profile 只装 index.js / client.js / package.json / patch，不带 core.js，
 * 所以这里不能 import './core.js'——那样宿主整个加载失败、热键彻底没反应。
 * 下面这份和 core.js 里的实现必须逐字等价，selftest 会比对两者输出。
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

export const name = 'dsh-command';
export const inject = ['connection'];

const SESSIONS_ROUTE = '/api/dsh-command.sessions';
const SEARCH_ROUTE = '/api/dsh-command.search';
const EXPORT_ROUTE = '/api/dsh-command.export';
const DIAG_ROUTE = '/api/dsh-command.diag';
const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

// 标题只需要文件开头一点点内容，别把 3MB 的会话整份解压
const TITLE_SCAN_BYTES = 512 * 1024;
const TITLE_MAX_CHARS = 90;
const EXPORT_MAX_FRAMES = 4000;

const titleCache = new Map();

function sessionsRoot() {
  return path.join(os.homedir(), '.dsh', 'sessions');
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
function exportMarkdown(id) {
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
  const lines = ['# 会话导出', '', `- 会话 ID：\`${safeId}\``, `- 工作区：\`${project}\``, ''];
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
      lines.push('## 你', '', body.trim(), '');
      turns += 1;
    } else if (/assistant/i.test(type)) {
      lines.push('## 助手', '', body.trim(), '');
      turns += 1;
    }
    if (turns > EXPORT_MAX_FRAMES) break;
  }
  if (turns === 0) lines.push('（没有解析出对话正文）');
  return { markdown: lines.join('\n'), id: safeId, project };
}

// —— 消息级全文索引 ——
// 目的是「搜到某句话」，所以索引的是每条消息的正文，而不是会话标题。
// 首次查询要把所有会话解压一遍（你机器上 15MB ≈ 0.5s），之后按 size+mtime 缓存。
const messageIndex = new Map();
const MESSAGE_MAX_CHARS = 4000;
const INDEX_TOTAL_CHARS_CAP = 24 * 1024 * 1024;

function roleOfEvent(type) {
  if (!type) return null;
  if (/user|human|prompt/i.test(type)) return 'user';
  if (/assistant|model|answer|reply/i.test(type)) return 'assistant';
  return null;
}

function extractMessages(text, fallbackTime) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let evt;
    try {
      evt = JSON.parse(line);
    } catch {
      continue;
    }
    const type = String(evt.type || evt.kind || '');
    const role = roleOfEvent(type);
    if (!role) continue;
    const payload = evt.data || evt.payload || evt;
    const body = firstStringDeep(payload, 0);
    if (!body) continue;
    const trimmed = String(body).trim();
    if (!trimmed) continue;
    out.push({
      role,
      text: trimmed.length > MESSAGE_MAX_CHARS ? trimmed.slice(0, MESSAGE_MAX_CHARS) : trimmed,
      time: typeof evt.time === 'number' ? evt.time : fallbackTime,
    });
  }
  return out;
}

/** 列出所有会话文件（不读内容，只 readdir + stat）。 */
function sessionFiles() {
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
      out.push({ file, sessionId: session.name, project: decodeProject(project.name), stat });
    }
  }
  return out;
}

/** 从指定偏移读文件尾部，避免每次把 7MB 的会话整份读进来。 */
function readFrom(file, from) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.max(0, size - from);
    const buf = Buffer.alloc(len);
    if (len > 0) fs.readSync(fd, buf, 0, len, from);
    return buf;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 推进单个文件的索引：从上次停下的帧往后解，最多吃 budget 个「解压后字符」。
 * 7MB 的会话一次解完要 400ms，会堵住宿主，所以切成小步、跨多次调用完成。
 */
function advanceFile(item, budget) {
  let entry = messageIndex.get(item.file);
  if (!entry || entry.size !== item.stat.size || entry.mtimeMs !== item.stat.mtimeMs) {
    entry = {
      size: item.stat.size,
      mtimeMs: item.stat.mtimeMs,
      sessionId: item.sessionId,
      project: item.project,
      updatedAt: item.stat.mtimeMs,
      title: '',
      messages: [],
      nextByte: 0,
      done: false,
    };
    messageIndex.set(item.file, entry);
  }
  if (entry.done) return entry;

  let buf;
  try {
    buf = readFrom(item.file, entry.nextByte);
  } catch {
    entry.done = true;
    return entry;
  }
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
    try {
      text = zlib.zstdDecompressSync(buf.subarray(start, end)).toString('utf8');
    } catch {
      // 尾帧还没写完：下次从这一帧重试，绝不能标记完成
      break;
    }
    consumed += text.length;
    for (const m of extractMessages(text, item.stat.mtimeMs)) {
      m.lower = m.text.toLowerCase();
      entry.messages.push(m);
    }
    entry.nextByte += end - start;  // end 是 buf 内的绝对位置，增量要减掉本帧起点
    if (consumed >= budget) { k += 1; break; }
  }
  if (k >= starts.length && entry.nextByte >= item.stat.size) entry.done = true;
  return entry;
}

/** 按文件数上限推进索引，返回还差多少文件没索引完。 */
function indexSome(maxFiles, budget) {
  const files = sessionFiles();
  const alive = new Set(files.map((f) => f.file));
  for (const key of [...messageIndex.keys()]) if (!alive.has(key)) messageIndex.delete(key);

  let cooked = 0;
  let pending = 0;
  for (const item of files) {
    const hit = messageIndex.get(item.file);
    const fresh = hit && hit.size === item.stat.size && hit.mtimeMs === item.stat.mtimeMs && hit.done;
    if (fresh) continue;
    if (cooked >= maxFiles) { pending += 1; continue; }
    const entry = advanceFile(item, budget);
    if (!entry.title) entry.title = sessionTitle(item.file, item.stat);
    cooked += 1;
    if (!entry.done) pending += 1;
  }
  return { pending, total: files.length };
}

/** 后台预热：每次吃 2MB 解压内容，让用户按热键时索引已经跑完大半。 */
function warmIndex(stopFlag) {
  if (stopFlag.done) return;
  let left = 0;
  try {
    left = indexSome(1, 4 * 1024 * 1024).pending;
  } catch {
    left = 0;
  }
  if (left > 0) setTimeout(() => warmIndex(stopFlag), 40);
  else stopFlag.done = true;
}

/** 跨会话搜消息正文。返回按时间倒序的命中，带上下文片段。 */
function searchMessages(query, limit) {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return { query: q, hits: [], sessions: 0, messages: 0, truncated: false, pending: 0 };
  const state = indexSome(2, 1536 * 1024);

  const max = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const hits = [];
  let messageCount = 0;
  let chars = 0;
  let truncated = false;

  for (const entry of messageIndex.values()) {
    for (const m of entry.messages) {
      messageCount += 1;
      chars += m.text.length;
      if (chars > INDEX_TOTAL_CHARS_CAP) { truncated = true; break; }
      const at = m.lower.indexOf(q);
      if (at < 0) continue;
      hits.push({
        sessionId: entry.sessionId,
        title: entry.title,
        project: entry.project,
        role: m.role,
        time: m.time,
        snippet: makeSnippet(m.text, at, q.length),
        offset: at,
        length: m.text.length,
      });
    }
    if (truncated) break;
  }

  hits.sort((a, b) => (b.time || 0) - (a.time || 0));
  return {
    query: q,
    hits: hits.slice(0, max),
    total: hits.length,
    sessions: messageIndex.size,
    messages: messageCount,
    truncated,
    pending: state.pending,
  };
}

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function diagLog(entry) {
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
export const __test = { listSessions, exportMarkdown, titleFromEvents, searchMessages, _index: () => [...messageIndex.values()].map((e) => ({ size: e.size, msgs: e.messages.length, nextByte: e.nextByte, done: e.done, session: String(e.sessionId).slice(0, 8) })) };

export function apply(ctx) {  diagLog({ ev: 'host-apply', pid: process.pid });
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
          const q = url.searchParams.get('q') || '';
          const limit = url.searchParams.get('limit') || 30;
          const started = Date.now();
          const result = searchMessages(q, limit);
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
          const { markdown, id } = exportMarkdown(url.searchParams.get('id'));
          return new Response(markdown, {
            headers: {
              'content-type': 'text/markdown; charset=utf-8',
              'content-disposition': `attachment; filename="${id}.md"`,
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

    // 后台预热消息索引：先让用户按热键时就已经有一半索引可搜
    const stopFlag = { done: false };
    setTimeout(() => warmIndex(stopFlag), 800);
  } catch (err) {
    console.warn('[dsh-command] host apply failed:', err);
    diagLog({ ev: 'host-apply-error', err: String((err && err.message) || err) });
  }
}
