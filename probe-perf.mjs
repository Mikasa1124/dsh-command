// 实测：真实会话建索引耗时、缓存后查询耗时、索引态是否自洽。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __test } from './index.js';

const list = __test.listSessions();
if (!list.length) {
  console.log('没有会话可测');
  process.exit(0);
}
const cur = list[0];
const root = path.join(os.homedir(), '.dsh', 'sessions');
let file = null;
for (const p of fs.readdirSync(root)) {
  const f = path.join(root, p, cur.id, 'session.v4.jsonl.zstd');
  if (fs.existsSync(f)) { file = f; break; }
}
if (!file) {
  console.log('找不到会话文件');
  process.exit(0);
}
const size = fs.statSync(file).size;
console.log('会话 ' + String(cur.id).slice(0, 10) + ' / 文件 ' + Math.round(size / 1024) + ' KB');

__test.sessionIndex.clear();
const t0 = Date.now();
let r = null;
let rounds = 0;
do {
  r = __test.searchSession(cur.id, '插件', 30, 4 * 1024 * 1024, cur.title);
  rounds += 1;
} while (!r.done && rounds < 80);
const buildMs = Date.now() - t0;
console.log('建索引：' + rounds + ' 轮 / ' + buildMs + 'ms / ' + r.indexed + ' 条消息');

const t1 = Date.now();
for (let i = 0; i < 20; i += 1) __test.searchSession(cur.id, '插件', 30, 4 * 1024 * 1024, cur.title);
const cachedMs = Date.now() - t1;
console.log('缓存后 20 次查询：' + cachedMs + 'ms（平均 ' + Math.round(cachedMs / 20) + 'ms）');

const entry = __test.sessionIndex.get(file);
console.log(
  '索引态：done=' + entry.done +
  ' 游标=' + entry.nextByte + '/' + size +
  ' 窗口=' + Math.round(entry.window / 1024) + 'KB' +
  ' 表大小=' + __test.sessionIndex.size,
);
console.log('命中 ' + r.hits.length + ' 条 / 共 ' + r.total + '，首条第 ' + (r.hits[0] ? r.hits[0].ordinal : '-') + ' 条');
