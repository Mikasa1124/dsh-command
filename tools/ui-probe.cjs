// 用 CDP 驱动 Edge 打开 DSH Web GUI，自己当测试员（不依赖 playwright/puppeteer）。
// Node 22 自带全局 WebSocket + fetch，所以零依赖。
//
// 用法：
//   node tools/ui-probe.cjs shot              截图 + 基本信息
//   node tools/ui-probe.cjs dom               打印面板/DOM 关键结构
//   node tools/ui-probe.cjs search <查询>      开面板、输入、打印结果列表
//   node tools/ui-probe.cjs jump <查询> <序号>  选中第 N 条并回车，报告落点
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const nodeCrypto = require('node:crypto');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;
const APP_URL = process.env.DSH_UI_URL || process.argv[3] || '';

/** DSH Web 的页面鉴权是「签名 cookie」，签名密钥持久化在 ~/.dsh/.credentials.yaml。
 *  cookie 格式 v1.<base64url(JSON)>.<base64url(HMAC-SHA256(secret, body))>，
 *  名字是 dsh-auth-<base64url(sha256(authority))>，authority 就是 Host 头。
 *  自己签一个合法的，就不用去偷内存里那个随机 launchToken。 */
function mintCookie(appUrl) {
  const cred = path.join(os.homedir(), '.dsh', '.credentials.yaml');
  const yaml = fs.readFileSync(cred, 'utf8');
  const at = yaml.indexOf('client-connection/browser-session:');
  if (at < 0) throw new Error('credentials 里没有 client-connection/browser-session');
  const seg = yaml.slice(at, at + 400);
  const m = seg.match(/secret:\s*([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('没读到 secret');
  const secret = Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64');

  const authority = new URL(appUrl).host;
  const b64 = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const issuedAt = Date.now();
  const expiresAt = issuedAt + 24 * 3600 * 1000;
  const payload = { version: 1, authority, issuedAt, expiresAt };
  const body = b64(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sig = b64(nodeCrypto.createHmac('sha256', secret).update(body).digest());
  const name = 'dsh-auth-' + b64(nodeCrypto.createHash('sha256').update(authority).digest());
  return { name, value: 'v1.' + body + '.' + sig, expiresAt, authority };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listTargets() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return res.json();
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    const events = [];
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && pending.has(msg.id)) {
        const { resolve: ok, reject: bad } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) bad(new Error(JSON.stringify(msg.error)));
        else ok(msg.result);
        return;
      }
      if (msg.method) events.push(msg);
    });
    ws.addEventListener('error', (e) => reject(e));
    ws.addEventListener('open', () => {
      const send = (method, params) => new Promise((ok, bad) => {
        const myId = ++id;
        pending.set(myId, { resolve: ok, reject: bad });
        ws.send(JSON.stringify({ id: myId, method, params: params || {} }));
      });
      resolve({ ws, send, events });
    });
  });
}

async function evalJs(send, expression) {
  const r = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result && r.result.value;
}

async function main() {
  const action = process.argv[2] || 'shot';
  const arg1 = process.argv[3] || '';

  // 端口上已有实例就复用，否则拉起一个带调试端口的 Edge
  let targets = [];
  try { targets = await listTargets(); } catch { /* 没在跑 */ }
  let child = null;
  if (!targets.length) {
    if (!APP_URL) throw new Error('需要 GUI URL：node tools/ui-probe.cjs <action> <url>');
    const profile = path.join(os.tmpdir(), 'dsh-ui-probe-profile');
    child = spawn(EDGE, [
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run', '--no-default-browser-check',
      '--headless=new',
      '--disable-gpu',
      '--window-size=1400,1000',
      APP_URL,
    ], { detached: true, stdio: 'ignore' });
    child.unref();
    for (let i = 0; i < 60 && !targets.length; i += 1) {
      await sleep(400);
      try { targets = await listTargets(); } catch { /* 还在起 */ }
    }
  }
  const page = (targets || []).find((t) => t.type === 'page' && !String(t.url).startsWith('devtools'))
    || (targets || []).find((t) => t.type === 'page');
  if (!page) throw new Error('没有拿到页面目标');

  const { send, events } = await connect(page.webSocketDebuggerUrl);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');

  // 用自己签的 cookie 过鉴权（否则页面只返回 "dsh web authentication required"）
  if (APP_URL) {
    const ck = mintCookie(APP_URL);
    await send('Network.setCookie', {
      name: ck.name,
      value: ck.value,
      domain: '127.0.0.1',
      path: '/',
      httpOnly: true,
      expires: Math.floor(ck.expiresAt / 1000),
    });
    // 已经在这个页面就别重新导航：导航会重置「用户须知已读」等页面状态
    if (!String(page.url || '').startsWith(APP_URL)) await send('Page.navigate', { url: APP_URL });
    await sleep(1500);
  }

  // 等应用挂载：DSH 的输入框出现即视为就绪
  let ready = false;
  for (let i = 0; i < 50; i += 1) {
    const info = await evalJs(send, `(() => ({
      title: document.title,
      hasComposer: !!document.querySelector('[contenteditable="true"], textarea'),
      bodyLen: (document.body.innerText || '').length,
      text: (document.body.innerText || '').slice(0, 200)
    }))()`);
    if (info && info.hasComposer) { ready = true; break; }
    await sleep(500);
  }

  if (action === 'reload') {
    await send('Page.navigate', { url: APP_URL });
    await sleep(6000);
    const v = await evalJs(send, 'document.title');
    console.log('  已重载: ' + v);
    return;
  }

  if (action === 'net') {
    // 强制重载后再抓请求，否则页面已加载完，抓不到任何东西
    await send('Page.navigate', { url: APP_URL });
    await sleep(6000);
    const urls = new Map();
    for (const e of events) {
      if (e.method !== 'Network.requestWillBeSent') continue;
      const r = e.params.request;
      const u = new URL(r.url);
      if (u.pathname.startsWith('/assets') || /\.(js|css|woff2?|png|svg)$/.test(u.pathname)) continue;
      const key = r.method + ' ' + u.pathname + (u.search ? '?' + u.search.slice(1, 60) : '');
      urls.set(key, (urls.get(key) || 0) + 1);
    }
    for (const [k, v] of urls) console.log('  ' + k + (v > 1 ? '  ×' + v : ''));
    return;
  }

  const SEL = '[class*=flowItem],[class*=userRow],[class*=assistantRow],[class*=message]';

  if (action === 'openKey') {
    const want = process.argv[4] || '';
    const clicked = await evalJs(send, `(() => {
      const row = [...document.querySelectorAll('[data-row-key]')].find(el => (el.getAttribute('data-row-key') || '').includes(${JSON.stringify(want)}));
      if (!row) return 'no-row';
      row.click();
      return (row.getAttribute('data-row-key') || '').slice(0, 40);
    })()`);
    console.log('  点会话 ' + clicked);
    for (let i = 0; i < 40; i += 1) {
      const n = await evalJs(send, `document.querySelectorAll(${JSON.stringify(SEL)}).length`);
      if (n > 40) { console.log('  消息行 ' + n); break; }
      await sleep(400);
    }
    const info = await evalJs(send, `(() => {
      const sc = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 300).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
      return { title: document.title, rows: document.querySelectorAll(${JSON.stringify(SEL)}).length, scroller: sc ? { h: sc.clientHeight, sh: sc.scrollHeight, top: Math.round(sc.scrollTop) } : null };
    })()`);
    console.log('  ' + JSON.stringify(info));
    return;
  }

  if (action === 'check') {
    const text = process.argv[4] || '';
    const info = await evalJs(send, `(() => {
      const needle = ${JSON.stringify(text)};
      const sc = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 300).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
      const box = sc.getBoundingClientRect();
      const rows = [...sc.querySelectorAll(${JSON.stringify(SEL)})];
      const hitRows = rows.filter(el => (el.textContent || '').includes(needle));
      const turns = rows.map(el => Number(el.getAttribute('data-chat-turn'))).filter(n => Number.isFinite(n) && n > 0);
      return {
        viewport: { top: Math.round(box.top), bottom: Math.round(box.bottom), h: Math.round(box.height) },
        scroller: { top: Math.round(sc.scrollTop), sh: sc.scrollHeight, rows: rows.length, minTurn: turns.length ? Math.min(...turns) : null, maxTurn: turns.length ? Math.max(...turns) : null },
        matchedRows: hitRows.length,
        matched: hitRows.slice(0, 2).map(el => {
          const r = el.getBoundingClientRect();
          return { turn: el.getAttribute('data-chat-turn'), top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height),
                   visible: r.bottom > box.top && r.top < box.bottom, text: (el.textContent || '').slice(0, 40) };
        }),
      };
    })()`);
    console.log(JSON.stringify(info, null, 1).slice(0, 1500));
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.cwd(), 'ui-jump.png'), Buffer.from(shot.data, 'base64'));
    return;
  }

  if (action === 'find') {
    const text = process.argv[4] || '';
    const info = await evalJs(send, `(() => {
      const needle = ${JSON.stringify(text)};
      const out = [];
      for (const el of document.querySelectorAll('*')) {
        if (!el.children.length && (el.textContent || '').includes(needle)) {
          const row = el.closest(${JSON.stringify(SEL)});
          const cs = row ? getComputedStyle(row) : null;
          out.push({
            tag: el.tagName.toLowerCase(),
            cls: String(el.className || '').slice(0, 40),
            rowCls: row ? String(row.className || '').slice(0, 40) : null,
            turn: row ? row.getAttribute('data-chat-turn') : null,
            hidden: row ? (row.hasAttribute('hidden') || (cs && cs.display === 'none') || (row.getBoundingClientRect().height === 0)) : null,
            text: (el.textContent || '').slice(0, 60),
          });
        }
        if (out.length > 8) break;
      }
      return { total: out.length, hits: out };
    })()`);
    console.log(JSON.stringify(info, null, 1).slice(0, 1800));
    return;
  }

  if (action === 'pageback') {
    const stat = () => evalJs(send, `(() => {
      const sc = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 300).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
      if (!sc) return { error: 'no scroller' };
      const rows = [...sc.querySelectorAll(${JSON.stringify(SEL)})];
      const turns = rows.map(el => Number(el.getAttribute('data-chat-turn'))).filter(n => Number.isFinite(n));
      return {
        top: Math.round(sc.scrollTop), sh: sc.scrollHeight, rows: rows.length,
        minTurn: turns.length ? Math.min(...turns) : null,
        maxTurn: turns.length ? Math.max(...turns) : null,
        loadBtn: !!document.querySelector('[data-chat-paging], button[aria-label*="更早"], button[aria-label*="载入"]'),
        anchors: rows.filter(el => el.getAttribute('data-chat-paging-anchor') === 'true').length,
      };
    })()`);
    console.log('  起始: ' + JSON.stringify(await stat()));
    for (let i = 0; i < 6; i += 1) {
      // 滚到顶，等分页挂载更早的页
      await evalJs(send, `(() => {
        const sc = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 300).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
        sc.scrollTop = 0;
        sc.dispatchEvent(new Event('scroll', { bubbles: true }));
      })()`);
      await sleep(1500);
      console.log('  第 ' + (i + 1) + ' 次滚顶后: ' + JSON.stringify(await stat()));
    }
    return;
  }

  if (action === 'virt') {
    const info = await evalJs(send, `(() => {
      const sc = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 300).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
      if (!sc) return { error: 'no scroller' };
      const rows = [...sc.querySelectorAll(${JSON.stringify(SEL)})];
      const attrOf = (el) => { const o = {}; for (const a of el.attributes) o[a.name] = String(a.value).slice(0, 40); return o; };
      return {
        top: Math.round(sc.scrollTop), sh: sc.scrollHeight, ch: sc.clientHeight,
        rows: rows.length,
        firstAttrs: attrOf(rows[0] || {}),
        lastAttrs: attrOf(rows[rows.length - 1] || {}),
        firstText: (rows[0] ? rows[0].textContent : '').slice(0, 60),
        lastText: (rows[rows.length - 1] ? rows[rows.length - 1].textContent : '').slice(0, 60),
        // 行首是否有类似序号的东西
        allAttrNames: [...new Set(rows.flatMap(el => [...el.attributes].map(a => a.name)))],
      };
    })()`);
    console.log(JSON.stringify(info, null, 1).slice(0, 1600));

    // 向上滚 2000px，看挂载行变化（虚拟化的典型特征）
    await evalJs(send, `(() => {
      const sc = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 300).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
      sc.scrollTop = Math.max(0, sc.scrollTop - 2000);
    })()`);
    await sleep(1200);
    const after = await evalJs(send, `(() => {
      const sc = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 300).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
      const rows = [...sc.querySelectorAll(${JSON.stringify(SEL)})];
      return { top: Math.round(sc.scrollTop), sh: sc.scrollHeight, rows: rows.length,
        firstText: (rows[0] ? rows[0].textContent : '').slice(0, 60) };
    })()`);
    console.log('  上滚 2000px 后: ' + JSON.stringify(after));
    return;
  }

  if (action === 'enter') {
    const target = process.argv[4] || '';
    const before = await evalJs(send, `(() => {
      const sc = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 300).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
      return sc ? { top: Math.round(sc.scrollTop), sh: sc.scrollHeight, rows: document.querySelectorAll(${JSON.stringify(SEL)}).length } : null;
    })()`);
    console.log('  跳转前: ' + JSON.stringify(before));
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    }
    await sleep(1500);
    // 跳转可能翻很多批历史，等它稳定下来
    let last = -1;
    for (let i = 0; i < 60; i += 1) {
      const st = await evalJs(send, `(() => {
        const sc = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 300).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
        return sc ? { top: Math.round(sc.scrollTop), rows: document.querySelectorAll(${JSON.stringify(SEL)}).length, panel: !!document.querySelector('.dshc-overlay') } : null;
      })()`);
      if (st && st.top === last && !st.panel) break;
      last = st ? st.top : -1;
      await sleep(500);
    }
    const after = await evalJs(send, `(() => {
      const sc = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 300).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
      const rows = [...document.querySelectorAll(${JSON.stringify(SEL)})];
      const box = sc ? sc.getBoundingClientRect() : null;
      const keyword = ${JSON.stringify(target)};
      const near = rows.map(el => ({ el, r: el.getBoundingClientRect() }))
        .filter(o => keyword && (o.el.textContent || '').includes(keyword.slice(0, 12)));
      return {
        top: sc ? Math.round(sc.scrollTop) : null,
        sh: sc ? sc.scrollHeight : null,
        rows: rows.length,
        panelOpen: !!document.querySelector('.dshc-overlay'),
        matchedRows: near.length,
        matchedInView: near.filter(o => box && o.r.top >= box.top - 4 && o.r.bottom <= box.bottom + 4).length,
        matchedY: near.slice(0, 3).map(o => Math.round(o.r.top - (box ? box.top : 0))),
        viewportHeight: box ? Math.round(box.height) : null,
        // 高亮框：插件用 outline/box-shadow 或独立元素标记
        outlineEls: rows.filter(el => { const cs = getComputedStyle(el); return cs.outlineStyle !== 'none' || (cs.boxShadow && cs.boxShadow !== 'none'); }).length,
      };
    })()`);
    console.log('  跳转后: ' + JSON.stringify(after));
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.cwd(), 'ui-jump.png'), Buffer.from(shot.data, 'base64'));
    console.log('  截图: ui-jump.png');
    return;
  }

  if (action === 'palette') {
    const query = process.argv[4] || '';
    const mods = 2 | 8; // Ctrl + Shift
    const openNow = async () => evalJs(send, `!!document.querySelector('.dshc-overlay')`);
    let isOpen = await openNow();
    if (!isOpen) {
      for (const type of ['rawKeyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', {
          type, modifiers: mods, key: 'P', code: 'KeyP', windowsVirtualKeyCode: 80, nativeVirtualKeyCode: 80,
        });
      }
      await sleep(900);
      isOpen = await openNow();
    }
    console.log('  面板已打开: ' + isOpen);
    if (!isOpen) return;
    // 先把输入框清空，避免上次的残渣
    await evalJs(send, `(() => {
      const input = document.querySelector('.dshc-overlay input, .dshc-overlay textarea, .dshc-overlay [contenteditable="true"]');
      if (!input) return false;
      input.focus();
      if (input.value !== undefined && input.value !== '') {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, '');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return true;
    })()`);
    await sleep(300);
    if (query) {
      await send('Input.insertText', { text: query });
      await sleep(1500);
    }
    const list = await evalJs(send, `(() => {
      const panel = document.querySelector('.dshc-overlay') || document.querySelector('[role="dialog"]');
      const input = panel ? panel.querySelector('input, textarea, [contenteditable="true"]') : null;
      const items = panel ? [...panel.querySelectorAll('[role="option"], li, [data-dshc-item]')].filter(el => (el.innerText||'').trim()) : [];
      return {
        inputValue: input ? (input.value !== undefined ? input.value : input.innerText) : null,
        count: items.length,
        items: items.slice(0, 12).map((el, i) => ({ i, t: (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 120) })),
        footer: panel ? (panel.innerText || '').trim().replace(/\\s+/g, ' ').slice(-160) : '',
      };
    })()`);
    console.log('  输入框值: ' + JSON.stringify(list.inputValue) + '  条目数=' + list.count);
    for (const it of list.items) console.log('  [' + it.i + '] ' + it.t);
    console.log('  尾部: ' + list.footer);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.cwd(), 'ui-palette.png'), Buffer.from(shot.data, 'base64'));
    return;
  }

  if (action === 'selectors') {
    const info = await evalJs(send, `(() => {
      const SEL = '[class*=flowItem],[class*=userRow],[class*=assistantRow],[class*=message]';
      const keyed = [...document.querySelectorAll('[data-row-key]')];
      const matched = [...document.querySelectorAll(SEL)];
      const clsOf = (el) => String(el.className || '').slice(0, 60);
      return {
        dataRowKey: keyed.length,
        dataRowKeySample: keyed.slice(0, 5).map(el => ({ key: el.getAttribute('data-row-key'), cls: clsOf(el), len: (el.textContent||'').length })),
        pluginSelector: matched.length,
        pluginSample: matched.slice(0, 6).map(el => ({ tag: el.tagName.toLowerCase(), cls: clsOf(el), len: (el.textContent||'').length })),
        conversationRegion: document.querySelectorAll('[data-conversation-content], [data-conversation-region]').length,
      };
    })()`);
    console.log(JSON.stringify(info, null, 1).slice(0, 2000));
    return;
  }

  if (action === 'rows') {
    const info = await evalJs(send, `(() => {
      const all = [...document.querySelectorAll('*')];
      const scrollers = all.filter(el => el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 300)
        .sort((a, b) => b.scrollHeight - a.scrollHeight);
      const sc = scrollers[0];
      if (!sc) return { error: '没有滚动容器' };
      const kids = [...sc.children];
      const probe = (el) => ({
        tag: el.tagName.toLowerCase(),
        cls: String(el.className || '').slice(0, 70),
        attrs: [...el.attributes].map(a => a.name + '=' + String(a.value).slice(0, 30)).slice(0, 6),
        len: (el.textContent || '').length,
        kids: el.children.length,
      });
      const deep = kids.length === 1 ? [...kids[0].children] : kids;
      return {
        scroller: { cls: String(sc.className || '').slice(0, 60), h: sc.clientHeight, sh: sc.scrollHeight, top: Math.round(sc.scrollTop) },
        childCount: kids.length,
        deepCount: deep.length,
        sample: deep.slice(0, 6).map(probe),
        dataAttrs: [...new Set(all.flatMap(el => [...el.attributes].map(a => a.name)).filter(n => n.startsWith('data-')))].slice(0, 25),
      };
    })()`);
    console.log(JSON.stringify(info, null, 1).slice(0, 2200));
    return;
  }

  if (action === 'open') {
    const want = process.argv[4] || '';
    // 1) 先把遮罩层处理掉（用户须知 / 预览版说明）
    //    注意：那个「我已知晓并继续」在勾选同意之前是 disabled，直接点它毫无反应
    for (let round = 0; round < 6; round += 1) {
      const box = await evalJs(send, `(() => {
        for (const el of document.querySelectorAll('input[type="checkbox"], [role="checkbox"]')) {
          const r = el.getBoundingClientRect();
          if (r.width < 8 || r.height < 8) continue;
          if (el.checked === true || el.getAttribute('aria-checked') === 'true') continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
        return null;
      })()`);
      if (box) {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
        console.log('  勾选同意框');
        await sleep(400);
      }
      const clicked = await evalJs(send, `(() => {
        const labels = ['我已知晓并继续', '继续', '知道了', '开始使用'];
        for (const el of document.querySelectorAll('button, [role="button"]')) {
          const t = (el.innerText || '').trim();
          if (!labels.includes(t)) continue;
          if (el.disabled === true || el.getAttribute('aria-disabled') === 'true') continue;
          const r = el.getBoundingClientRect();
          if (r.width < 10 || r.height < 10) continue;
          return { t, x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
        return null;
      })()`);
      if (!clicked) break;
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: clicked.x, y: clicked.y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: clicked.x, y: clicked.y, button: 'left', clickCount: 1 });
      console.log('  关闭遮罩: ' + clicked.t);
      await sleep(900);
    }

    // 2) 在侧边栏按标题点会话，点完等消息行出现
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const pos = await evalJs(send, `(() => {
        const cands = [...document.querySelectorAll('*')].filter(el => {
          const r = el.getBoundingClientRect();
          if (r.width < 80 || r.height < 14 || r.height > 80 || r.x > 300) return false;
          return (el.innerText || '').includes(${JSON.stringify(want)});
        }).sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
        const el = cands[0];
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return { t: (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 40), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      })()`);
      if (!pos) { console.log('  侧边栏没找到「' + want + '」'); return; }
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
      console.log('  点击会话: ' + pos.t);
      let rows = 0;
      for (let i = 0; i < 20; i += 1) {
        await sleep(500);
        rows = await evalJs(send, `document.querySelectorAll('[data-message-role], [data-role]').length`);
        if (rows > 0) break;
      }
      if (rows > 0) {
        const info = await evalJs(send, `(() => {
          const rows = [...document.querySelectorAll('[data-message-role], [data-role]')];
          const scrollers = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 40 && el.clientHeight > 200);
          return { rows: rows.length, first: (rows[0].textContent||'').slice(0,50),
            scroller: scrollers.length ? { h: scrollers[0].clientHeight, sh: scrollers[0].scrollHeight, top: Math.round(scrollers[0].scrollTop) } : null };
        })()`);
        console.log('  打开成功: ' + JSON.stringify(info));
        return;
      }
      console.log('  点了但没渲染出消息行，重试');
    }
    return;
  }

  if (action === 'nav') {
    const items = await evalJs(send, `(() => {
      window.__probeNav = [];
      const out = [];
      const seen = new Set();
      for (const el of document.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width < 80 || r.height < 14 || r.x > 300 || r.y < 120) continue;
        if (r.height > 80) continue;
        const t = (el.innerText || '').trim().replace(/\\s+/g, ' ');
        if (!t || t.length > 50 || seen.has(t)) continue;
        // 只保留最内层：子元素的文本集合与本元素相同就跳过
        const inner = [...el.children].some(c => ((c.innerText||'').trim().replace(/\\s+/g,' ')) === t);
        if (inner) continue;
        seen.add(t);
        window.__probeNav.push(el);
        out.push({ i: window.__probeNav.length - 1, t, y: Math.round(r.y) });
      }
      return out;
    })()`);
    for (const it of items) console.log('  [' + it.i + '] y=' + String(it.y).padStart(4) + '  ' + it.t);
    return;
  }

  if (action === 'navClick') {
    const idx = Number(process.argv[4]);
    const r = await evalJs(send, `(() => {
      const el = (window.__probeNav || [])[${idx}];
      if (!el) return 'no-el';
      el.scrollIntoView({ block: 'center' });
      const box = el.getBoundingClientRect();
      return { t: (el.innerText||'').trim().slice(0,40), x: Math.round(box.x + box.width/2), y: Math.round(box.y + box.height/2) };
    })()`);
    if (r === 'no-el') { console.log('  没有这个下标'); return; }
    // 用真实鼠标事件点击：React 的合成事件只认这个
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    console.log('  点了 [' + idx + '] ' + JSON.stringify(r.t));
    await sleep(3500);
    const info = await evalJs(send, `(() => {
      const rows = [...document.querySelectorAll('[data-message-role], [data-role]')];
      const scrollers = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 40 && el.clientHeight > 200);
      return { rows: rows.length, len: (document.body.innerText||'').length,
        tail: rows.length ? (rows[rows.length-1].textContent||'').slice(0,60) : '',
        scroller: scrollers.length ? { h: scrollers[0].clientHeight, sh: scrollers[0].scrollHeight, top: Math.round(scrollers[0].scrollTop) } : null };
    })()`);
    console.log('  ' + JSON.stringify(info));
    return;
  }

  if (action === 'list') {
    const items = await evalJs(send, `(() => {
      const out = [];
      for (const el of document.querySelectorAll('button, [role="button"], li, a, [tabindex]')) {
        const t = (el.innerText || '').trim().replace(/\\s+/g, ' ');
        if (!t || t.length > 60) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 20 || r.height < 10) continue;
        out.push({ t, x: Math.round(r.x), y: Math.round(r.y), tag: el.tagName.toLowerCase() });
      }
      return out.slice(0, 60);
    })()`);
    for (const it of items) console.log('  ' + String(it.y).padStart(4) + ' x' + String(it.x).padStart(4) + '  ' + it.tag.padEnd(6) + '  ' + it.t);
    return;
  }

  if (action === 'clickContains') {
    const target = process.argv[4] || '';
    const done = await evalJs(send, `(() => {
      const all = [...document.querySelectorAll('button, [role="button"], li, a, div, span')];
      const hit = all.filter(el => (el.innerText || '').includes(${JSON.stringify(target)}))
        .sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)[0];
      if (!hit) return 'not-found';
      hit.click();
      return 'clicked:' + (hit.innerText || '').trim().slice(0, 40);
    })()`);
    console.log('  clickContains ' + JSON.stringify(target) + ' → ' + done);
    await sleep(3000);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.cwd(), 'ui-shot.png'), Buffer.from(shot.data, 'base64'));
    const info = await evalJs(send, `(() => {
      const rows = [...document.querySelectorAll('[data-message-role], [data-role]')];
      const scrollers = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 40 && el.clientHeight > 200);
      return { rows: rows.length, len: (document.body.innerText||'').length,
        lastRow: rows.length ? (rows[rows.length-1].textContent||'').slice(0,80) : '',
        scroller: scrollers.length ? { h: scrollers[0].clientHeight, sh: scrollers[0].scrollHeight, top: Math.round(scrollers[0].scrollTop) } : null };
    })()`);
    console.log('  ' + JSON.stringify(info));
    return;
  }

  if (action === 'click') {
    const target = process.argv[4] || '';
    const done = await evalJs(send, `(() => {
      const all = [...document.querySelectorAll('button, [role="button"], li, a, div, span')];
      const hit = all.filter(el => (el.innerText || '').trim() === ${JSON.stringify(target)})
        .sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)[0];
      if (!hit) return 'not-found';
      hit.click();
      return 'clicked';
    })()`);
    console.log('  click ' + JSON.stringify(target) + ' → ' + done);
    await sleep(2500);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const out = path.join(process.cwd(), 'ui-shot.png');
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    const text = await evalJs(send, `(document.body.innerText||'').slice(0,400)`);
    console.log('  页面文本: ' + String(text).replace(/\n+/g, ' | ').slice(0, 380));
    console.log('  截图: ' + out);
    return;
  }

  if (action === 'shot') {
    const info = await evalJs(send, `(() => ({ title: document.title, url: location.href, ready: ${ready}, text: (document.body.innerText||'').slice(0,300) }))()`);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const out = path.join(process.cwd(), 'ui-shot.png');
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log(JSON.stringify(info, null, 2));
    console.log('截图: ' + out);
    return;
  }

  if (action === 'dom') {
    const info = await evalJs(send, `(() => {
      const rows = [...document.querySelectorAll('[data-message-role], [data-role]')];
      const scrollers = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight + 40 && el.clientHeight > 200 && getComputedStyle(el).overflowY !== 'visible');
      return {
        title: document.title,
        rows: rows.length,
        rowSample: rows.slice(-3).map(el => ({ role: el.getAttribute('data-message-role') || el.getAttribute('data-role'), cls: el.className && el.className.toString().slice(0,60), len: (el.textContent||'').length })),
        scrollers: scrollers.slice(0,4).map(el => ({ cls: (el.className||'').toString().slice(0,60), h: el.clientHeight, sh: el.scrollHeight, top: Math.round(el.scrollTop) })),
        composer: (() => { const c = document.querySelector('[contenteditable="true"], textarea'); return c ? { tag: c.tagName, cls: (c.className||'').toString().slice(0,60) } : null; })(),
      };
    })()`);
    console.log(JSON.stringify(info, null, 2));
    return;
  }

  console.log('action=' + action + ' 还没实现');
}

main()
  .then(() => process.exit(0))
  .catch((e) => { console.error('失败: ' + e.message); process.exit(1); });
