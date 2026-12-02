// 索引行为回归测试：用临时目录造一个「追加写入」的会话文件，
// 验证三件事：
//   1) 文件变大时游标继续，不从 0 重来（否则活跃会话永远索引不完）
//   2) 新追加的内容能被吃进来
//   3) 文件变小 / 等长但 mtime 变了 → 必须重建（否则读到的是旧内容）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { __test } from './index.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-command-index-'));
const file = path.join(dir, 'session.v4.jsonl.zstd');

function evt(type, text, seq) {
  return JSON.stringify({
    type,
    seq,
    time: 1796000000000 + seq,
    data: { turn: 1, step: 1, content: [{ type: 'text', text }] },
  });
}

function frame(...lines) {
  const raw = lines.join('\n') + '\n';
  return zlib.zstdCompressSync(Buffer.from(raw, 'utf8'));
}

function item() {
  const stat = fs.statSync(file);
  return { file, sessionId: 'probe-session', project: 'probe', stat };
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? '  ✓ ' : '  ✗ ') + name + (detail ? ' → ' + detail : ''));
}

try {
  // ── 空白无关：flat 串必须去掉空白，且 flat 下标能映射回原文
  fs.writeFileSync(file, frame(evt('user/message', '会卡在dsh会话里的加载更早这里', 1)));
  __test.sessionIndex.delete(file);
  const e0 = __test.advanceSession(item(), null);
  const m0 = e0.messages[0];
  const target = '会卡在dsh会话里的加载更早这里';
  check('索引为每条消息存了去空白的 flat 串', !!m0 && m0.flat === target.toLowerCase(),
    m0 ? JSON.stringify(m0.flat) : '无消息');
  const spacedQ = '会卡在 dsh 会话里的加载更早这里'.replace(/\s+/g, '').toLowerCase();
  const flatAt = m0 ? m0.flat.indexOf(spacedQ) : -1;
  const rawAt = flatAt >= 0 ? __test.flatToRaw(m0.text, flatAt) : -1;
  check('带空格的查询在 flat 上能定位，并映射回原文下标 0', flatAt === 0 && rawAt === 0,
    'flatAt=' + flatAt + ' rawAt=' + rawAt);
  // ── 第一帧：两条消息
  fs.writeFileSync(file, frame(evt('user/message', '第一句：插件怎么用', 1), evt('assistant/message', '第二句：按 Ctrl+Shift+P', 2)));
  __test.sessionIndex.clear();
  let entry = __test.advanceSession(item(), 8 * 1024 * 1024);
  check('首次索引吃到 2 条消息', entry.messages.length === 2, '实得 ' + entry.messages.length);
  check('读到文件末尾时标记 done', entry.done === true, 'done=' + entry.done);
  const cursor1 = entry.nextByte;
  check('游标停在文件末尾', cursor1 === fs.statSync(file).size, cursor1 + ' vs ' + fs.statSync(file).size);

  // ── 追加一帧：模拟会话继续写入
  fs.appendFileSync(file, frame(evt('user/message', '第三句：追加的内容', 3)));
  entry = __test.advanceSession(item(), 8 * 1024 * 1024);
  check('追加后不重建索引（消息累积到 3 条）', entry.messages.length === 3, '实得 ' + entry.messages.length);
  check('追加后 done 重新变成 true', entry.done === true, 'done=' + entry.done);
  check(
    '游标从旧位置继续而不是归零',
    entry.nextByte > cursor1,
    '旧 ' + cursor1 + ' → 新 ' + entry.nextByte,
  );
  check('新内容真的被解析出来', entry.messages[2] && entry.messages[2].text.includes('追加的内容'), String(entry.messages[2] && entry.messages[2].text).slice(0, 20));

  // ── 等长但 mtime 变化：内容被重写，必须重建
  const sizeBefore = fs.statSync(file).size;
  const rewritten = frame(evt('user/message', '重写后的唯一一句', 9));
  const pad = Buffer.alloc(Math.max(0, sizeBefore - rewritten.length));
  fs.writeFileSync(file, Buffer.concat([rewritten, pad]));
  const now = new Date(Date.now() + 5000);
  fs.utimesSync(file, now, now);
  entry = __test.advanceSession(item(), 8 * 1024 * 1024);
  check('等长但 mtime 变化时重建索引', entry.messages.length === 1, '实得 ' + entry.messages.length);

  // ── 文件变小：也必须重建
  fs.writeFileSync(file, frame(evt('assistant/message', '缩小后的内容', 11)));
  entry = __test.advanceSession(item(), 8 * 1024 * 1024);
  check('文件变小时重建索引', entry.messages.length === 1, '实得 ' + entry.messages.length);

  // ── 内存上限：塞 5 个不同文件，索引表应只保留 3 个
  __test.sessionIndex.clear();
  for (let i = 0; i < 5; i += 1) {
    const f = path.join(dir, 's' + i + '.zstd');
    fs.writeFileSync(f, frame(evt('user/message', '内容 ' + i, i)));
    __test.advanceSession({ file: f, sessionId: 's' + i, project: 'probe', stat: fs.statSync(f) }, 1024 * 1024);
  }
  check('索引表最多保留 3 个会话', __test.sessionIndex.size === 3, '实得 ' + __test.sessionIndex.size);
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

const failed = results.filter((r) => !r.ok);
console.log('');
console.log(failed.length ? '失败 ' + failed.length + ' 项：\n  ' + failed.map((r) => r.name + ' → ' + r.detail).join('\n  ') : '全部通过 (' + results.length + ' 项)');
process.exit(failed.length ? 1 : 0);
