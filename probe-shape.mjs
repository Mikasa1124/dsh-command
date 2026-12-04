import path from 'node:path';

const mod = await import('file:///' + path.join(process.cwd(), 'index.js').replace(/\\/g, '/'));
const sessions = mod.__test.listSessions();
console.log('会话数:', sessions.length);
console.log('第一条的字段:', JSON.stringify(sessions[0], null, 1).slice(0, 600));
