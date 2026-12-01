// 一键建远端并推送：先探远端在不在，不在就打印建仓链接。
// 用法：node publish.cjs
const { execFileSync, spawnSync } = require('node:child_process');

const OWNER = 'Mikasa1124';
const REPO = 'dsh-command';
const URL = `https://github.com/${OWNER}/${REPO}.git`;

function run(cmd, args, opts) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function hasRemote() {
  // 注意：空仓库时 ls-remote --exit-code 会返回 2（"no matching refs"），
  // 不能用它判断仓库不存在，否则刚建好的仓库会被误判。
  const r = spawnSync('git', ['ls-remote', URL], { encoding: 'utf8' });
  if (r.status !== 0) {
    const msg = String(r.stderr || '');
    if (/Repository not found|does not exist|not found/i.test(msg)) return false;
    if (/could not read Username|Authentication failed/i.test(msg)) {
      throw new Error('远端拒绝认证，先确认 git 凭据（GCM）可用');
    }
    return false;
  }
  return true;
}

function main() {
  try {
    run('git', ['rev-parse', '--git-dir']);
  } catch {
    console.error('当前目录不是 git 仓库，先 git init');
    process.exit(1);
  }

  let exists = false;
  try {
    exists = hasRemote();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  if (!exists) {
    console.log(`远端还没有 ${OWNER}/${REPO}。\n`);
    console.log('1) 打开这个链接建一个空的 public 仓库（不要勾 README / .gitignore / license）：');
    console.log(`   https://github.com/new?name=${REPO}&visibility=public\n`);
    console.log('2) 建好后再跑一次 node publish.cjs');
    process.exit(2);
  }

  const remotes = run('git', ['remote']).split('\n').filter(Boolean);
  if (remotes.includes('origin')) run('git', ['remote', 'set-url', 'origin', URL]);
  else run('git', ['remote', 'add', 'origin', URL]);

  console.log('推送 HEAD → main …');
  const out = spawnSync('git', ['push', '-u', 'origin', 'HEAD:main', '--force'], { encoding: 'utf8' });
  if (out.status !== 0) {
    console.error(String(out.stderr || out.stdout));
    process.exit(1);
  }
  console.log(String(out.stderr || out.stdout).trim());
  console.log(`\n完成：https://github.com/${OWNER}/${REPO}`);
}

main();
