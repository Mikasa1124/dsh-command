// 回答「别人把压缩包交给 AI 装，能用吗」——先验证包是否自足
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const BUILTIN = new Set(['fs', 'os', 'path', 'zlib', 'crypto', 'node:fs', 'node:os', 'node:path', 'node:zlib', 'node:crypto']);

function specifiers(src) {
  const imports = [...src.matchAll(/^\s*import\s+[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  const bareImports = [...src.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  const requires = [...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  return [...new Set([...imports, ...bareImports, ...requires])];
}

console.log('==== 1) index.js（宿主侧）外部依赖 ====');
const hostSpecs = specifiers(fs.readFileSync('index.js', 'utf8'));
console.log('  specifiers:', JSON.stringify(hostSpecs));
const hostExt = hostSpecs.filter((s) => !BUILTIN.has(s) && !s.startsWith('.'));
console.log('  第三方依赖:', hostExt.length ? JSON.stringify(hostExt) : '无 ✓');

console.log('\n==== 2) client.js（浏览器侧）外部依赖 ====');
const cliSpecs = specifiers(fs.readFileSync('client.js', 'utf8'));
console.log('  specifiers:', JSON.stringify(cliSpecs));
const cliExt = cliSpecs.filter((s) => !['react', 'react-dom', 'react/jsx-runtime'].includes(s) && !s.startsWith('.'));
console.log('  超出宿主注入范围的:', cliExt.length ? JSON.stringify(cliExt) : '无 ✓');

console.log('\n==== 3) package.json 声明的入口是否都在包里 ====');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
for (const f of pkg.files) console.log('  files 条目 ' + f + ' → ' + (fs.existsSync(f) ? '存在' : '缺失 ✗'));
console.log('  exports →', JSON.stringify(pkg.exports));
console.log('  dsh.bundle.patch →', pkg.dsh.bundle.patch, fs.existsSync(pkg.dsh.bundle.patch) ? '存在' : '缺失 ✗');

console.log('\n==== 4) cordis.patch.yml 内容（决定是否被插件树加载）====');
console.log(fs.readFileSync('cordis.patch.yml', 'utf8').split('\n').map((l) => '  ' + l).join('\n'));

console.log('\n==== 5) profile 的 bundles 现状（决定手动拷贝能不能生效）====');
const profilePkg = 'C:/Users/lai.zx/.dsh/profiles/desktop/package.json';
if (fs.existsSync(profilePkg)) {
  const p = JSON.parse(fs.readFileSync(profilePkg, 'utf8'));
  const bundles = (p.dsh && p.dsh.profile && p.dsh.profile.bundles) || [];
  console.log('  bundles:', JSON.stringify(bundles));
  console.log('  含 dsh-command:', bundles.includes('dsh-command') ? '是' : '否 ← 只拷文件不写这里就不会加载');
  console.log('  dependencies.dsh-command:', (p.dependencies && p.dependencies['dsh-command']) || '未声明');
} else {
  console.log('  读不到 ' + profilePkg);
}

console.log('\n==== 6) GitHub release 资产 ====');
function token() {
  const out = execFileSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
  return out.split('\n').find((l) => l.startsWith('password=')).slice('password='.length).trim();
}
(async () => {
  const res = await fetch('https://api.github.com/repos/Mikasa1124/dsh-command/releases', {
    headers: { Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github+json', 'User-Agent': 'dsh' },
  });
  const body = await res.json();
  console.log('  releases 数量 =', Array.isArray(body) ? body.length : '?', '（0 表示没有可直接下载的 tgz）');
})();
