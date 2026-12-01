// 继续审计：
//   1) 客户端死符号与重复挂载
//   2) 宿主导出上限（EXPORT_MAX_FRAMES）是否会让长会话静默截断
//   3) 诊断日志有没有轮转
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { __test } from './index.js';

const client = fs.readFileSync('client.js', 'utf8');
const host = fs.readFileSync('index.js', 'utf8');

console.log('=== 客户端符号引用次数 ===');
for (const name of ['setInputValue', 'needleChunks', 'findTextNode', 'rowElements', 'conversationScroller', 'conversationRoot', 'messageContainer', 'highlighted', 'scrollableAncestor', 'detectActiveSession', 'copyWorkspacePath', 'debugKeys', 'parseQuery']) {
  const n = (client.match(new RegExp('\\b' + name + '\\b', 'g')) || []).length;
  console.log('  ' + name.padEnd(20) + ' x' + n + (n <= 1 ? '   ← 可能是死代码' : ''));
}

console.log('\n=== 重复挂载保护 ===');
console.log('  mount 里有已挂载判断: ' + (/mounted/.test(client) ? '有' : '无'));
console.log('  apply 里 try/catch: ' + (/apply: /.test(client) ? '有' : '无'));

console.log('\n=== 宿主导出上限 ===');
const m = host.match(/const EXPORT_MAX_FRAMES = (\d+)/);
console.log('  EXPORT_MAX_FRAMES = ' + (m ? m[1] : '?'));
const root = path.join(os.homedir(), '.dsh', 'sessions');
let worst = { frames: 0, file: '', size: 0 };
for (const p of fs.readdirSync(root)) {
  const pd = path.join(root, p);
  if (!fs.statSync(pd).isDirectory()) continue;
  for (const sid of fs.readdirSync(pd)) {
    const f = path.join(pd, sid, 'session.v4.jsonl.zstd');
    if (!fs.existsSync(f)) continue;
    const buf = fs.readFileSync(f);
    let frames = 0;
    for (let i = 0; i < buf.length - 3; i += 1) {
      if (buf[i] === 0x28 && buf[i + 1] === 0xb5 && buf[i + 2] === 0x2f && buf[i + 3] === 0xfd) frames += 1;
    }
    if (frames > worst.frames) worst = { frames, file: path.basename(sid).slice(0, 12), size: buf.length };
  }
}
console.log('  最大会话：' + worst.file + ' 共 ' + worst.frames + ' 帧 / ' + Math.round(worst.size / 1024) + 'KB');
console.log('  ' + (worst.frames > Number(m && m[1]) ? '✗ 超过上限，导出会被静默截断' : '✓ 在上限内'));

console.log('\n=== 诊断日志 ===');
const log = path.join(os.homedir(), '.dsh', 'dsh-command-diag.log');
if (fs.existsSync(log)) {
  const st = fs.statSync(log);
  const lines = fs.readFileSync(log, 'utf8').trim().split('\n').length;
  console.log('  ' + Math.round(st.size / 1024) + 'KB / ' + lines + ' 行');
  console.log('  宿主有轮转逻辑: ' + (/rotate|DIAG_MAX|truncate/.test(host) ? '有' : '✗ 无（会无限增长）'));
} else {
  console.log('  日志还不存在');
}

console.log('\n=== 导出截断检测 ===');
const list = __test.listSessions();
const cur = list[0];
const md = __test.exportMarkdown(cur.id, '');
console.log('  导出 ' + md.markdown.length + ' 字符，末尾' + (md.markdown.includes('截断') ? '有截断提示' : '无截断提示'));
