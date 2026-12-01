import { __test } from './index.js';
const t0 = Date.now();
const sessions = __test.listSessions();
const ms = Date.now() - t0;
console.log('会话 ' + sessions.length + ' 个，耗时 ' + ms + 'ms');
for (const s of sessions.slice(0, 6)) {
  console.log('  ' + new Date(s.updatedAt).toISOString().slice(0, 16) + '  ' + Math.round(s.bytes / 1024) + 'KB  ' + s.title);
  console.log('      id=' + s.id.slice(0, 8) + '  project=' + s.project.slice(0, 60));
}
const empty = sessions.filter((s) => !s.title || s.title === '（读不出来）' || s.title === '（空会话）');
console.log('标题读不出来的：' + empty.length);
if (sessions.length) {
  const md = __test.exportMarkdown(sessions[0].id);
  console.log('\n导出测试：' + md.markdown.length + ' 字符，前 200 字：');
  console.log(md.markdown.slice(0, 200).replace(/\n/g, '⏎'));
}
