import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// 体检：装好的宿主半边到底能不能被 import。
// 热键没反应时先跑这个——九成是宿主模块加载失败，而不是客户端的事。
const installed = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-command', 'index.js');
try {
  await import(pathToFileURL(installed).href);
  console.log('宿主模块加载成功：' + installed);
  process.exit(0);
} catch (err) {
  console.error('宿主模块加载失败: ' + err.code);
  console.error('  ' + String(err.message).split('\n')[0]);
  process.exit(1);
}
