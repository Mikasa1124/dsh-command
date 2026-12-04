
// —— 作者本机运维脚本护栏 ——
{
  const user = String(process.env.USERNAME || process.env.USER || '').toLowerCase();
  if (user !== 'lai.zx' && process.env.DSH_COMMAND_LOCAL_OK !== '1') {
    console.error(
      '这是 dsh-command 作者本机专用的运维脚本，会直接改写 ~/.dsh/profiles/desktop。\n' +
        '别人的机器上请改用 DSH 设置 → 插件 → 安装（见 INSTALL-FOR-AI.md）。\n' +
        '确实要执行请设置环境变量 DSH_COMMAND_LOCAL_OK=1。'
    );
    process.exit(3);
  }
}

// 复原被恢复流程换掉的 LLM provider 配置。
//
// 事故：昨天恢复流程把 profile 的 cordis.patch.yml 换成了只含 ym-code-pro 的版本，
// 你原来的 company-dsh-plan（Wetokens 周期套餐，8 个模型）整段丢了。
// 三笠插件用 agentDefaultModel.currentSelection() 拿模型，选中的 provider 不存在就聊不动。
//
// 做法：以最完整的备份为底，按 provider id 合并（备份优先，当前文件补充），
//       只改 llm-pi-ai 这一条，其余条目原样保留。
//
// 用法：
//   node restore-llm.cjs --check   只打印合并结果
//   node restore-llm.cjs           写入（应用在跑会拒绝；cordis.patch.yml 是热重载文件）
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execSync } = require('node:child_process');

const YAML = (() => {
  for (const base of ['D:/dsh/resources/app/dsh/node_modules']) {
    try { return require(path.join(base, 'js-yaml')); } catch { /* 继续找 */ }
  }
  throw new Error('找不到 js-yaml（需要 D:\\dsh\\resources\\app\\dsh\\node_modules\\js-yaml）');
})();

const argv = process.argv.slice(2);
const checkOnly = argv.includes('--check');

const prof = path.join(os.homedir(), '.dsh', 'profiles', 'desktop');
const target = path.join(prof, 'cordis.patch.yml');

// 备份按「provider 数量」挑最全的那个
function providerCount(file) {
  try {
    const list = YAML.load(fs.readFileSync(file, 'utf8')) || [];
    const row = list.find((r) => r && r.id === 'llm-pi-ai');
    return Object.keys((row && row.config && row.config.providers) || {}).length;
  } catch { return -1; }
}

const candidates = fs.readdirSync(prof)
  .filter((f) => /^cordis\.patch\.yml\.bak-/.test(f))
  .map((f) => ({ file: path.join(prof, f), n: providerCount(path.join(prof, f)) }))
  .filter((c) => c.n > 0)
  .sort((a, b) => b.n - a.n);

if (candidates.length === 0) {
  console.error('没有可用的 patch 备份，无法复原 provider。');
  process.exit(1);
}

const curList = YAML.load(fs.readFileSync(target, 'utf8')) || [];
const curRow = curList.find((r) => r && r.id === 'llm-pi-ai');
const curProviders = (curRow && curRow.config && curRow.config.providers) || {};

const best = candidates[0];
const bestList = YAML.load(fs.readFileSync(best.file, 'utf8')) || [];
const bestRow = bestList.find((r) => r && r.id === 'llm-pi-ai');
const bestProviders = (bestRow && bestRow.config && bestRow.config.providers) || {};

console.log('当前 provider: ' + JSON.stringify(Object.keys(curProviders)));
console.log('备份 ' + path.basename(best.file) + ' provider: ' + JSON.stringify(Object.keys(bestProviders)));

// 合并：备份打底，当前文件里的同名 provider 覆盖（当前可能被手工改过），文档顺序稳定
const merged = {};
for (const [k, v] of Object.entries(bestProviders)) merged[k] = v;
for (const [k, v] of Object.entries(curProviders)) merged[k] = v;

const added = Object.keys(merged).filter((k) => !(k in curProviders));
const kept = Object.keys(merged).filter((k) => k in curProviders);

// 密钥可用性：provider 的 apiKeyEnv 在凭证 refs 或环境变量里找不到，恢复出来也连不上
let refs = {};
try {
  const credFile = path.join(os.homedir(), '.dsh', '.credentials.yaml');
  const cred = YAML.load(fs.readFileSync(credFile, 'utf8')) || {};
  refs = cred.refs || {};
} catch (err) {
  console.log('（读不到凭证文件，跳过密钥检查）');
}

function keyState(provider) {
  const env = provider && provider.apiKeyEnv;
  if (!env) return '无需密钥';
  if (refs[env]) return '有（凭证）';
  if (process.env[env]) return '有（环境变量）';
  return '缺！' + env + ' 无处可取';
}

console.log('\n将保留: ' + JSON.stringify(kept));
console.log('将补回: ' + JSON.stringify(added));
const dead = [];
for (const k of added) {
  const models = (merged[k].models || []).map((m) => m.id);
  const state = keyState(merged[k]);
  console.log('  ' + k + ' → ' + (merged[k].displayName || '') + '  密钥: ' + state);
  console.log('    模型: ' + JSON.stringify(models));
  if (state.startsWith('缺')) dead.push(k);
}
if (dead.length) {
  console.log('\n注意：' + dead.join('、') + ' 的密钥找不到，补回去也连不通，需要在 DSH 设置里重新填密钥后才有用。');
}

if (added.length === 0) {
  console.log('\nprovider 没有需要补回的。');
}

// 只替换 llm-pi-ai 这一条，其余条目原样写回
const nextList = curList.map((row) => {
  if (!row || row.id !== 'llm-pi-ai') return row;
  return {
    ...row,
    config: { ...(row.config || {}), providers: merged },
  };
});

/* ── 默认模型（agent-default-model）────────────────────────────────
 * dsh-base 的默认值是 provider: deepseek-official / model: deepseek-flash。
 * 这个 provider 在补回来的列表里若不存在，每次模型调用都会立刻产出
 * {type:'finish', reason:{kind:'error'}}（适配器不抛异常）——三笠这类读错字段的插件
 * 就表现为「她说嗯」。所以默认值必须指向一个真实存在且密钥可用的 provider。 */
const backupDefault = bestList.find((r) => r && r.id === 'agent-default-model');
const curDefault = nextList.find((r) => r && r.id === 'agent-default-model');
const curVal = (curDefault && curDefault.config) || {};
const backupVal = (backupDefault && backupDefault.config) || {};

function keyUsable(name) {
  const p = merged[name];
  if (!p) return false;
  if (!p.apiKeyEnv) return true;
  return Boolean(refs[p.apiKeyEnv] || process.env[p.apiKeyEnv]);
}

const order = [];
if (backupVal.provider) order.push({ provider: backupVal.provider, model: backupVal.model });
if (curVal.provider) order.push({ provider: curVal.provider, model: curVal.model });
for (const name of Object.keys(merged)) {
  const first = (merged[name].models || [])[0];
  order.push({ provider: name, model: first && first.id });
}
const pick = order.find((c) => c.provider && c.model && merged[c.provider] && keyUsable(c.provider)) || null;

console.log('\n默认模型: 当前 ' + JSON.stringify({ provider: curVal.provider, model: curVal.model }) +
  ' → 目标 ' + (pick ? JSON.stringify(pick) : '(无可用 provider，保持原样)'));

if (pick) {
  const at = nextList.findIndex((r) => r && r.id === 'agent-default-model');
  const row = { config: { provider: pick.provider, model: pick.model } };
  if (at >= 0) nextList[at] = { ...nextList[at], config: { ...(nextList[at].config || {}), ...row.config } };
  else nextList.push({ id: 'agent-default-model', name: '@deepseek-ai/dsh-agent-default-model', config: row.config });
}

if (added.length === 0 && !pick) {
  console.log('\n没有需要补回的内容。');
  process.exit(0);
}

if (checkOnly) {
  console.log('\n(--check 模式，未写文件)');
  process.exit(0);
}

function appRunning() {
  try {
    const out = execSync('tasklist /FI "IMAGENAME eq DeepSeek Harness.exe"', {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.toLowerCase().indexOf('deepseek harness.exe') >= 0;
  } catch { return false; }
}

if (appRunning()) {
  console.error('\n拒绝写入：DSH 正在运行。cordis.patch.yml 是被热重载的文件，');
  console.error('运行中改它会触发插件树重组（dsh-desktop-host 的重载有 bug）。请先完全退出应用。');
  process.exit(2);
}

const header = '# Your patch layer for this dsh profile, applied after every bundle layer:\n'
  + '# a top-level YAML array of loader patch entries (id-targeted config\n'
  + '# overrides, disables, and insert lists; `!!js` expressions allowed).\n';
const backup = target + '.bak-restore-llm-' + Date.now();
fs.copyFileSync(target, backup);
const body = YAML.dump(nextList, { lineWidth: 200, noRefs: true });
const tmp = target + '.tmp-' + process.pid;
fs.writeFileSync(tmp, header + body);
fs.renameSync(tmp, target);

console.log('\n已写回。备份: ' + path.basename(backup));
console.log('现在完全退出 DeepSeek Harness 再打开；打开后先在模型下拉里选一个模型，再试三笠。');
