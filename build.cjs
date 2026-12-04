// 构建：把 core.js 内联进 client.template.js → client.js
// 没有打包器、没有依赖，跑一次不到 50ms。
const fs = require('node:fs');
const path = require('node:path');

const here = __dirname;
const corePath = path.join(here, 'core.js');
const tplPath = path.join(here, 'client.template.js');
const outPath = path.join(here, 'client.js');

let core = fs.readFileSync(corePath, 'utf8');

// 去掉 ESM 语法，剩下的就是能直接内联的普通函数
core = core.replace(/export\s*\{[^}]*\};?/g, '');
core = core.replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let|var|class))/g, '');
core = core.trim();

if (/\bexport\b/.test(core)) {
  console.error('core.js 里还有 export，构建中止（内联后会语法错误）');
  process.exit(1);
}

const tpl = fs.readFileSync(tplPath, 'utf8');
if (!tpl.includes('/*__CORE__*/')) {
  console.error('client.template.js 缺少 /*__CORE__*/ 占位符');
  process.exit(1);
}

const indent = (text) => text.split('\n').map((line) => (line ? '  ' + line : line)).join('\n');
// 统一 LF 写出：源文件在 Windows 上可能带 CRLF，混进产物后
// 「build 产物与提交一致」这条 CI 检查就会永远失败，也让人没法判断是不是忘了跑构建。
const built = tpl.replace('/*__CORE__*/', indent(core)).split('\r\n').join('\n');
fs.writeFileSync(outPath, built);

// 构建产物必须能被解析，否则当场暴露
try {
  new Function(built);
} catch (err) {
  console.error('client.js 语法检查失败：' + err.message);
  process.exit(1);
}

const kb = (p) => (fs.statSync(p).size / 1024).toFixed(1) + ' KB';
console.log('客户端构建完成');
console.log('  core.js           ' + kb(corePath));
console.log('  client.template.js ' + kb(tplPath));
console.log('  client.js         ' + kb(outPath) + '  （语法检查通过）');
