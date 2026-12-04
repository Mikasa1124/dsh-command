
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

// 只做一件事：把默认模型指到一个真实存在、密钥可用的 provider。
//
// 为什么需要：dsh-base 的基线默认值是 provider: deepseek-official / model: deepseek-flash，
// 而 patch 层里若没有 agent-default-model 覆盖，就会用这个值。该 provider 不存在时，
// 每次模型调用立刻产出 {type:'finish', reason:{kind:'error'}}（适配器不抛异常），
// 读错字段的插件（如 dsh-mikasa-pet 读 chunk.finish）就只会回兜底台词。
//
// cordis.patch.yml 是 DSH 支持的运行期热重载文件（模型选择器 saveSelection 就写它），
// 所以这个脚本允许在应用运行时写入；但会先备份、后原子替换，并校验写出来的 YAML 合法。
//
// 用法：
//   node set-default-model.cjs --check         只看会怎么改
//   node set-default-model.cjs                 写入
//   node set-default-model.cjs --provider ym-code-pro --model ym-code-pro
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const YAML = require('D:/dsh/resources/app/dsh/node_modules/js-yaml');

const argv = process.argv.slice(2);
const checkOnly = argv.includes('--check');
function arg(name) {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : null;
}

const prof = path.join(os.homedir(), '.dsh', 'profiles', 'desktop');
const patchFile = path.join(prof, 'cordis.patch.yml');

const list = YAML.load(fs.readFileSync(patchFile, 'utf8')) || [];
const llmRow = list.find((r) => r && r.id === 'llm-pi-ai');
const providers = (llmRow && llmRow.config && llmRow.config.providers) || {};
const cur = list.find((r) => r && r.id === 'agent-default-model');
const curCfg = (cur && cur.config) || {};

console.log('当前默认模型: ' + JSON.stringify({ provider: curCfg.provider, model: curCfg.model }));
console.log('可用 provider: ' + JSON.stringify(Object.keys(providers)));

// 密钥可用性
let refs = {};
try {
  const cred = YAML.load(fs.readFileSync(path.join(os.homedir(), '.dsh', '.credentials.yaml'), 'utf8')) || {};
  refs = cred.refs || {};
} catch { /* 读不到就不做密钥检查 */ }

function usable(name) {
  const p = providers[name];
  if (!p) return false;
  if (!p.apiKeyEnv) return true;
  return Boolean(refs[p.apiKeyEnv] || process.env[p.apiKeyEnv]);
}

let provider = arg('provider');
let model = arg('model');
if (!provider) {
  // 默认挑第一个可用的 provider 的第一个模型
  provider = Object.keys(providers).find(usable) || null;
  if (provider) model = model || ((providers[provider].models || [])[0] || {}).id;
}

if (!provider || !providers[provider]) {
  console.error('✗ 没有可用 provider，先修 llm-pi-ai 的配置');
  process.exit(1);
}
if (!model) {
  console.error('✗ provider ' + provider + ' 没有模型');
  process.exit(1);
}
if (!usable(provider)) {
  console.error('✗ provider ' + provider + ' 的密钥取不到（' + providers[provider].apiKeyEnv + '）');
  process.exit(1);
}

const target = { provider, model };
const same = curCfg.provider === provider && curCfg.model === model;
console.log('目标默认模型: ' + JSON.stringify(target) + (same ? '  （已经是这个值）' : ''));

if (same) process.exit(0);
if (checkOnly) {
  console.log('(--check 模式，未写文件)');
  process.exit(0);
}

const at = list.findIndex((r) => r && r.id === 'agent-default-model');
if (at >= 0) list[at] = { ...list[at], config: { ...(list[at].config || {}), ...target } };
else list.push({ id: 'agent-default-model', name: '@deepseek-ai/dsh-agent-default-model', config: target });

const header = '# Your patch layer for this dsh profile, applied after every bundle layer:\n'
  + '# a top-level YAML array of loader patch entries (id-targeted config\n'
  + '# overrides, disables, and insert lists; `!!js` expressions allowed).\n';
const body = YAML.dump(list, { lineWidth: 200, noRefs: true });

// 写前自检：解析回来必须还能读出这条配置
const check = YAML.load(body);
const verify = (check || []).find((r) => r && r.id === 'agent-default-model');
if (!verify || verify.config.provider !== provider || verify.config.model !== model) {
  console.error('✗ 生成的 YAML 校验失败，已中止');
  process.exit(1);
}

const backup = patchFile + '.bak-default-' + Date.now();
fs.copyFileSync(patchFile, backup);
const tmp = patchFile + '.tmp-' + process.pid;
fs.writeFileSync(tmp, header + body);
fs.renameSync(tmp, patchFile);

console.log('已写入。备份: ' + path.basename(backup));
console.log('DSH 会热重载这个文件；如果没生效，完全退出再打开。');
