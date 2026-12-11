// dsh-command 客户端半边：Mod+K 命令面板。
// 只用浏览器 API + 平台注入的 React，不 require 任何内部包 —— 平台升级也打断不了它。
(function () {
  var boot = { loaded: false, mounted: false, errors: [] };
  window.__dshCommandBoot = boot;

  function record(text) {
    try {
      boot.errors.push(String(text).slice(0, 300));
      if (boot.errors.length > 6) boot.errors.shift();
    } catch (err) { /* ignore */ }
  }

  window.addEventListener('error', function (e) {
    if (!e) return;
    record((e.message || 'error') + (e.lineno ? ' @' + e.lineno : ''));
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    record('promise: ' + (r && r.message ? r.message : String(r)));
  });

  function beacon(ev, extra) {
    try {
      var body = { ev: ev, at: Date.now() };
      if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) body[k] = extra[k];
      if (typeof fetch === 'function') {
        fetch('api/dsh-command.diag', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          keepalive: true,
        }).catch(function () { /* ignore */ });
      }
    } catch (err) { /* ignore */ }
  }
  window.__dshCommandBeacon = beacon;

  // ===== core（构建时由 core.js 内联，勿手改这一段）=====
    // 纯函数：匹配与排序。客户端构建时会把这文件原样内联进 client.js，
  // 所以这里不许 require 任何东西，也不许出现默认导出。
  
  const KIND_WEIGHT = { command: 240, action: 160, session: 60 };
  
  function normalize(input) {
    return String(input == null ? '' : input)
      .toLowerCase()
      .replace(/[\s\u3000]+/g, ' ')
      .replace(/^[>\s]+/, '')
      .replace(/^[@/]/, '')
      .trim();
  }
  
  function compact(input) {
    return normalize(input).replace(/[\s\-_./\\:：()（）[\]【】]+/g, '');
  }
  
  /** 子序列匹配：query 的字符按顺序出现在 target 里。返回分数，未命中返回 null。 */
  function subsequenceScore(q, t) {
    let qi = 0;
    let score = 0;
    let run = 0;
    let lastIndex = -2;
    for (let ti = 0; ti < t.length && qi < q.length; ti += 1) {
      if (t[ti] !== q[qi]) { run = 0; continue; }
      // 连续命中加成，词边界命中加成
      run += 1;
      score += 10 + run * 6;
      if (ti === 0 || /[\s\-_./\\]/.test(t[ti - 1])) score += 18;
      if (ti === lastIndex + 1) score += 4;
      lastIndex = ti;
      qi += 1;
    }
    if (qi < q.length) return null;
    // 越短的目标越像用户想要的
    return score - Math.min(60, Math.max(0, t.length - q.length));
  }
  
  /** 单个字段打分：完全相等 > 前缀 > 子串 > 子序列。 */
  function fieldScore(q, text) {
    if (!q) return 0;
    const t = normalize(text);
    if (!t) return null;
    const tc = compact(text);
    const qc = compact(q);
    if (t === q || tc === qc) return 1200;
    if (t.startsWith(q)) return 1000 - Math.min(120, t.length);
    if (tc.startsWith(qc)) return 960 - Math.min(120, tc.length);
    const idx = t.indexOf(q);
    if (idx >= 0) return 800 - Math.min(200, idx * 3) - Math.min(80, t.length - q.length);
    const idxc = tc.indexOf(qc);
    if (idxc >= 0) return 740 - Math.min(200, idxc * 3);
    return subsequenceScore(qc, tc);
  }
  
  /** 一条条目可能有 label / detail / aliases / keywords 多个可搜字段。 */
  function itemScore(item, query) {
    const q = normalize(query);
    const base = KIND_WEIGHT[item.kind] || 0;
    if (!q) return base;
    const fields = [];
    if (item.label) fields.push([item.label, 1]);
    if (item.aliases) for (const a of item.aliases) fields.push([a, 0.82]);
    if (item.detail) fields.push([item.detail, 0.44]);
    if (item.keywords) for (const k of item.keywords) fields.push([k, 0.38]);
    let best = null;
    for (const [text, weight] of fields) {
      const s = fieldScore(q, text);
      if (s == null) continue;
      const v = s * weight;
      if (best == null || v > best) best = v;
    }
    if (best == null) return null;
    return best + base;
  }
  
  function rankItems(items, query, limit) {
    const q = normalize(query);
    const scored = [];
    for (let i = 0; i < items.length; i += 1) {
      const s = itemScore(items[i], q);
      if (s == null) continue;
      scored.push({ item: items[i], score: s, index: i });
    }
    scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
    const max = limit && limit > 0 ? limit : scored.length;
    return scored.slice(0, max).map((row) => row.item);
  }
  
  /** 给 UI 用：命中片段用 <mark> 之外的方式返回，这里只算区间，渲染交给客户端。 */
  function matchRange(query, text) {
    const q = normalize(query);
    const t = String(text == null ? '' : text);
    if (!q) return null;
    const lower = t.toLowerCase();
    const direct = lower.indexOf(q);
    if (direct >= 0) return { start: direct, end: direct + q.length };
  
    // normalize 会把连续空白折成一个空格，拿折叠后的串去原文 indexOf 会漏掉
    // 「原文两个空格、查询一个空格」这种正常情况。
    // 这时把查询里的空白编成 \s+ 在原文上搜，拿到的才是真实偏移。
    const ESCAPE_RE = /[.*+?^${}()|[\]\\]/g;
    const escapeRe = (s) => s.replace(ESCAPE_RE, (m) => '\\' + m);
    const body = q.split(' ').filter(Boolean).map(escapeRe).join('\\s+');
    if (!body) return null;
    let re;
    try { re = new RegExp(body, 'i'); } catch { return null; }
    const m = re.exec(t);
    return m ? { start: m.index, end: m.index + m[0].length } : null;
  }
  
  /**
   * 从一条消息里裁出命中前后各若干字的片段，两头用省略号标记。
   * 命中位置由调用方给出（避免重复做小写化）。
   */
  function makeSnippet(text, at, length, pad) {
    const src = String(text == null ? '' : text).replace(/\s+/g, ' ');
    const room = pad == null ? 34 : pad;
    const start = Math.max(0, at - room);
    const end = Math.min(src.length, at + length + room);
    const head = start > 0 ? '…' : '';
    const tail = end < src.length ? '…' : '';
    return head + src.slice(start, end) + tail;
  }
  // ===== core 结束 =====

  var SESSIONS_API = 'api/dsh-command.sessions';
  var SEARCH_API = 'api/dsh-command.search';
  var EXPORT_API = 'api/dsh-command.export';

  // 内置动作。aliases 是手写的拼音首字母，中文标签本身走子串匹配。
  function builtinActions() {
    return [
      { id: 'act-compact', kind: 'action', label: '压缩上下文', detail: '插入 /compact', aliases: ['yssw', 'compact'], run: function () { return injectText('/compact'); } },
      { id: 'act-clear', kind: 'action', label: '清空上下文', detail: '插入 /clear', aliases: ['qksw', 'clear'], run: function () { return injectText('/clear'); } },
      { id: 'act-model', kind: 'action', label: '切换模型', detail: '插入 /model', aliases: ['qhmx', 'model'], run: function () { return injectText('/model'); } },
      { id: 'act-permission', kind: 'action', label: '权限设置', detail: '插入 /permission', aliases: ['qksz', 'permission'], run: function () { return injectText('/permission'); } },
      { id: 'act-focus', kind: 'action', label: '聚焦输入框', detail: '把光标放回对话框', aliases: ['jjsrk', 'focus'], run: focusComposer },
      { id: 'act-copy-url', kind: 'action', label: '复制页面地址', detail: '当前 DSH 页面 URL', aliases: ['fzymdz', 'url'], run: function () { return copyText(String(location.href)); } },
      { id: 'act-copy-path', kind: 'action', label: '复制工作区路径', detail: '复制当前会话的工作目录', aliases: ['fzgzqlj', 'cwd'], run: copyWorkspacePath },
      // F5 / Ctrl+R 在桌面壳里被拦掉了，所以给自己留一个重载入口：
      // 改完客户端不清缓存的话，用户只能重启整个应用。
      {
        id: 'act-reload',
        kind: 'action',
        label: '重载客户端',
        detail: '刷新页面让改动生效（不动会话）',
        aliases: ['zzkh', 'reload', 'refresh'],
        keywords: ['f5', '刷新'],
        run: function () {
          setTimeout(function () { window.location.reload(); }, 150);
          return { ok: true, note: '正在重载客户端…' };
        },
      },
      {
        id: 'act-jump-diag',
        kind: 'action',
        label: '诊断跳转',
        detail: '把对话区结构写进 dsh-command-diag.log',
        aliases: ['zdtz', 'jumpdiag'],
        run: function () {
          var rows = rowElements();
          var scroller = conversationScroller();
          var content = null;
          try { content = document.querySelector("[data-conversation-content]"); } catch (err) { content = null; }
          var chain = [];
          var walk = content;
          for (var d = 0; d < 6 && walk; d += 1) {
            chain.push({
              depth: d,
              tag: walk.tagName,
              cls: String(walk.className || "").slice(0, 40),
              kids: walk.children ? walk.children.length : 0,
            });
            walk = walk.children && walk.children.length ? walk.children[0] : null;
          }
          beacon("jump-diag", {
            hasScroll: !!scroller,
            hasContent: !!content,
            rows: rows.length,
            scrollHeight: scroller ? scroller.scrollHeight : 0,
            clientHeight: scroller ? scroller.clientHeight : 0,
            scrollTop: scroller ? Math.round(scroller.scrollTop) : 0,
            chain: chain,
            samples: rows.slice(0, 4).map(function (el) {
              return {
                cls: String(el.className || "").slice(0, 40),
                text: String(el.textContent || "").replace(/\s+/g, " ").slice(0, 30),
              };
            }),
          });
          return { note: "已写跳转诊断（" + rows.length + " 行）" };
        },
      },

      {
        id: 'act-jump-probe',
        kind: 'action',
        label: '跳转自检',
        detail: '一次问完：谁能滚、谁的 scrollTop 会被钳',
        aliases: ['tzjc', 'jumpprobe'],
        run: function () {
          var vh = window.innerHeight || 900;
          var rows = topRows();
          var target = lastJumpEl && lastJumpEl.isConnected ? lastJumpEl : rows[Math.floor(rows.length / 2)];
          if (!target) return { note: '对话区里没有行，先打开一个有消息的会话' };
          var rect = target.getBoundingClientRect();
          var chain = [];
          var el = target;
          var depth = 0;
          while (el && el !== document.documentElement && depth < 14) {
            var cs = null;
            try { cs = window.getComputedStyle(el); } catch (err) { cs = null; }
            var canOverflow = cs ? cs.overflowY : '?';
            var before = el.scrollTop;
            var small = -1;
            var big = -1;
            try {
              el.scrollTop = before + 200;
              small = Math.round(el.scrollTop - before);
              // 关键实验：一次跳很远，看会不会被钳回
              el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - 2000);
              big = Math.round(el.scrollTop);
              el.scrollTop = before;
            } catch (err) { /* ignore */ }
            chain.push({
              d: depth,
              tag: el.tagName,
              cls: String(el.className || '').slice(0, 26),
              ov: String(canOverflow || '-').slice(0, 10),
              sh: el.scrollHeight,
              ch: el.clientHeight,
              st: Math.round(before),
              small: small,
              big: big,
              attr: el.hasAttribute && el.hasAttribute('data-conversation-scroll') ? 'SCROLL' : '',
            });
            el = el.parentElement;
            depth += 1;
          }
          var focus = focusBoxInRow(target, needleChunks(String(target.textContent || '').slice(0, 200)));
          var host = null;
          try { host = document.querySelector('[data-conversation-scroll]'); } catch (err) { host = null; }
          var body = findScrollport();
          beacon('jump-probe', {
            vh: vh,
            rows: rows.length,
            rowTop: Math.round(rect.top),
            rowHeight: Math.round(rect.height),
            ratio: Math.round(viewportInfo(target).ratio * 100) / 100,
            isInView: isInView(target),
            hasFocus: !!focus,
            hostIsBody: !!(host && body && host === body),
            bodyCls: body ? String(body.className || '').slice(0, 24) : 'none',
            chain: chain,
          });
          var rolled = chain.filter(function (c) { return c.small > 0; });
          var clamped = chain.filter(function (c) { return c.small > 0 && c.big >= 0 && c.big < c.sh - c.ch - 1800; });
          return {
            note: '可滚 ' + rolled.length + ' 层，其中 ' + clamped.length + ' 层大跳被钳；行高 ' + Math.round(rect.height) + '/' + vh + '，片段' + (focus ? '已定位' : '未定位'),
          };
        },
      },

      {
        id: 'act-scroll-diag',
        kind: 'action',
        label: '诊断滚动',
        detail: '列出候选滚动容器与可写性',
        aliases: ['zdgd', 'scrolldiag'],
        run: function () {
          var seeds = [];
          var root = null;
          try { root = document.querySelector("[data-conversation-scroll]"); } catch (err) { root = null; }
          if (root) {
            seeds.push(root);
            var desc = [];
            try { desc = Array.prototype.slice.call(root.querySelectorAll("*")); } catch (err) { desc = []; }
            for (var i = 0; i < desc.length && i < 2000; i += 1) {
              if (desc[i].scrollHeight > desc[i].clientHeight + 8) seeds.push(desc[i]);
            }
          }
          var report = seeds.slice(0, 8).map(function (el) {
            var prev = el.scrollTop;
            var writable = false;
            try {
              el.scrollTop = prev + 40;
              writable = el.scrollTop !== prev;
              el.scrollTop = prev;
            } catch (err) { writable = false; }
            return {
              cls: String(el.className || "").slice(0, 34),
              sh: el.scrollHeight,
              ch: el.clientHeight,
              st: Math.round(prev),
              writable: writable,
              overflowY: (function () {
                try { return window.getComputedStyle(el).overflowY; } catch (e) { return "?"; }
              })(),
            };
          });
          beacon("scroll-diag", { picked: findScrollport() ? "yes" : "none", report: report });
          return { note: "已写滚动诊断（" + report.length + " 个候选）" };
        },
      },

      { id: 'act-diag', kind: 'action', label: '写一条诊断', detail: '把当前状态写进 dsh-command-diag.log', aliases: ['xzd', 'diag'], run: 'diag' },
    ];
  }

  var COMMANDS = [
    { id: 'cmd-plan', kind: 'command', label: '/plan', detail: '计划模式', aliases: ['plan', 'jhms'] },
    { id: 'cmd-goal', kind: 'command', label: '/goal', detail: '目标模式', aliases: ['goal', 'mbms'] },
    { id: 'cmd-export', kind: 'command', label: '/export', detail: '导出会话', aliases: ['export', 'dc'] },
    { id: 'cmd-file', kind: 'command', label: '/file', detail: '附加文件', aliases: ['file', 'fjwj'] },
  ];

  /** 输入框：必须是“看得见”的那个。
   *  文档里常有隐藏 textarea（量宽、复制兜底），抓错就等于往空气里打字。
   *  对话框固定在界面底部，所以取“底边最靠下”的那个可见候选。 */
  function composerEl() {
    var nodes = [];
    try { nodes = Array.prototype.slice.call(document.querySelectorAll('textarea,[contenteditable="true"]')); } catch (err) { return null; }
    var best = null;
    var bestBottom = -Infinity;
    for (var i = 0; i < nodes.length; i += 1) {
      var el = nodes[i];
      if (el.closest && el.closest(".dshc-overlay")) continue;
      if (el.disabled || el.readOnly) continue;
      if (el.getAttribute && el.getAttribute("aria-hidden") === "true") continue;
      var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (!rect || rect.width < 40 || rect.height < 12) continue;
      var bottom = rect.top + rect.height;
      if (bottom > bestBottom) { bestBottom = bottom; best = el; }
    }
    return best;
  }

  function focusComposer() {
    var el = composerEl();
    if (!el) return { ok: false, note: '没找到输入框' };
    try { el.focus(); } catch (err) { /* ignore */ }
    return { ok: true, note: '已聚焦输入框' };
  }

  /** 往对话框塞文本：React 受控组件要走原生 setter，contenteditable 走 execCommand。 */
  function injectText(text) {
    var el = composerEl();
    if (!el) { copyText(text); return { ok: false, note: '没找到输入框，已复制到剪贴板' }; }
    try {
      el.focus();
      if (el.tagName === 'TEXTAREA') {
        var setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        var current = String(el.value || '');
        var next = current && !/\s$/.test(current) ? current + ' ' + text : current + text;
        setter.call(el, next);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        document.execCommand('insertText', false, text);
      }
      return { ok: true, note: '已插入 ' + text };
    } catch (err) {
      copyText(text);
      return { ok: false, note: '插入失败，已复制' };
    }
  }

  function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () { /* ignore */ });
      } else {
        var ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      return { ok: true, note: '已复制：' + (text.length > 40 ? text.slice(0, 40) + '…' : text) };
    } catch (err) {
      return { ok: false, note: '复制失败' };
    }
  }

  // 用得多的排前面：次数为主，24 小时内用过的再加一档
  var USAGE_KEY = "dshcUsage";

  function readUsage() {
    try { return JSON.parse(window.localStorage.getItem(USAGE_KEY) || "{}") || {}; } catch (err) { return {}; }
  }

  function bumpUsage(id) {
    if (!id) return;
    try {
      var usage = readUsage();
      var cur = usage[id] || { n: 0, at: 0 };
      usage[id] = { n: cur.n + 1, at: Date.now() };
      window.localStorage.setItem(USAGE_KEY, JSON.stringify(usage));
    } catch (err) { /* ignore */ }
  }

  function usageScore(id) {
    var usage = readUsage();
    var hit = usage[id];
    if (!hit) return 0;
    var fresh = Date.now() - Number(hit.at || 0) < 24 * 3600 * 1000 ? 1.5 : 0;
    return Number(hit.n || 0) + fresh;
  }

  function sortByUsage(items) {
    if (items.length < 2) return items;
    return items.slice().sort(function (a, b) {
      var d = usageScore(b.id) - usageScore(a.id);
      return d !== 0 ? d : 0;
    });
  }

  function copyWorkspacePath() {
    var cur = window.__dshCommandCurrent;
    if (cur && cur.project) return copyText(cur.project);
    return loadCurrentSession().then(function (item) {
      return item && item.project ? copyText(item.project) : { ok: false, note: '没找到当前会话的工作区' };
    });
  }

  function debugKeys() {
    try { return window.localStorage && window.localStorage.getItem('dshcDebug') === '1'; } catch (err) { return false; }
  }


  // 只取「当前会话」= 最近写入的那个会话文件，用来复制工作区路径 / 导出本会话。
  // 不产出会话条目：会话搜索平台自己的 Ctrl+K 就能做，重复做没意义，而且命中跳不过去。
  // 当前会话 = 侧栏里高亮的那条（按标题回查），认不出来才退回「最近写入的会话文件」。
  // 只按 mtime 猜的话，打开旧会话不发消息时会指错。
  // 侧栏高亮项 → 会话对象。用「压扁后最长匹配」打分，而不是第一个撞上的就返回：
  // 会话标题经常互相包含（「插件」vs「插件跳转」），first-hit 很容易认错。
  function detectActiveSession(list) {
    var selectors = '[aria-current="page"],[aria-current="true"],[data-active="true"],[data-selected="true"]';
    var nodes = [];
    try { nodes = Array.prototype.slice.call(document.querySelectorAll(selectors)); } catch (err) { return null; }
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < nodes.length; i += 1) {
      var el = nodes[i];
      if (el.closest && el.closest(".dshc-overlay")) continue;
      var text = squash(el.textContent || "").slice(0, 400);
      if (text.length < 2) continue;
      for (var j = 0; j < list.length; j += 1) {
        var title = squash(list[j].title || "");
        if (title.length < 2) continue;
        var probe = title.slice(0, 24);
        var at = text.indexOf(probe.slice(0, 12));
        if (at < 0) continue;
        // 匹配到的标题片段越长越好，位置越靠前越好
        var score = probe.length * 10 - at;
        if (score > bestScore) { bestScore = score; best = list[j]; }
      }
    }
    return best;
  }

  var sessionCache = { at: 0, list: [] };

  function loadCurrentSession() {
    var fresh = Date.now() - sessionCache.at < 3000 && sessionCache.list.length;
    var pending = fresh
      ? Promise.resolve(sessionCache.list)
      : fetch(SESSIONS_API, { headers: { accept: "application/json" } })
          .then(function (res) { return res.json(); })
          .then(function (data) {
            var list = (data && data.sessions) || [];
            sessionCache = { at: Date.now(), list: list };
            return list;
          })
          .catch(function (err) {
            record("current-session: " + ((err && err.message) || err));
            return [];
          });
    return pending.then(function (list) {
      var picked = detectActiveSession(list) || list[0] || null;
      window.__dshCommandCurrent = picked;
      return picked;
    });
  }

  function exportCurrentSession(pushToast, q) {
    return loadCurrentSession().then(function (cur) {
      if (!cur) { pushToast("没找到当前会话"); return; }
      var a = document.createElement("a");
      a.href = EXPORT_API + "?id=" + encodeURIComponent(cur.id) + (q ? "&q=" + encodeURIComponent(q) : "");
      a.download = String(cur.id).slice(0, 20) + ".md";
      document.body.appendChild(a);
      a.click();
      a.remove();
      pushToast("正在导出本会话");
    });
  }

  // ===== 当前会话内查找（纯 DOM，不碰宿主） =====
  // 只搜当前会话，因为跨会话的命中跳不过去——搜出来只是噪音。
  // 命中的节点引用直接留着，回车就拿它 scrollIntoView，比再找一遍准。

  // 前缀语法：">" 只找动作/命令，"#" 只找本会话原文，不打前缀则两边都搜
  /** 输入法残渣：中文句子中间夹着拼音字母和 ' 分隔符，例如「怎么一个wen't」。
   *  只在中英混排时剥离，纯英文查询保持原样。 */
  function stripImeNoise(text) {
    var s = String(text || "");
    if (!/[\u4e00-\u9fa5]/.test(s)) return s;              // 纯英文：不动
    if (!/[A-Za-z]/.test(s)) return s;
    var cleaned = s
      .replace(/[A-Za-z][A-Za-z']+/g, "")                    // 连续字母（含 '）一律视为残渣
      .replace(/['’]+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned.length >= 1 ? cleaned : s;
  }

  function parseQuery(raw) {
    var trimmed = String(raw || "").replace(/^\s+/, "");
    if (trimmed.charAt(0) === ">") return { mode: "actions", q: trimmed.slice(1).trim() };
    if (trimmed.charAt(0) === "#") return { mode: "messages", q: trimmed.slice(1).trim() };
    return { mode: "all", q: trimmed.trim() };
  }

  // 侧栏里的会话标题/预览绝不能算「本会话原文」：
  // DSH 的侧栏不是 <nav>/<aside>，所以除了语义标签还要按角色与类名兜一层。
  var SIDEBAR_SELECTOR = [
    "nav",
    "aside",
    "[role=navigation]",
    "[role=complementary]",
    "[role=menu]",
    "[data-session-id]",
    "[class*=sidebar]",
    "[class*=Sidebar]",
    "[class*=session-list]",
    "[class*=SessionList]",
    "[class*=history]",
    "[class*=History]",
    "[class*=conversation-list]"
].join(",");

  function makeSnippetClient(text, at, len) {
    var pad = 30;
    var flat = String(text || "").replace(/\s+/g, " ");
    var start = Math.max(0, at - pad);
    var end = Math.min(flat.length, at + len + pad);
    return (start > 0 ? "…" : "") + flat.slice(start, end) + (end < flat.length ? "…" : "");
  }

  // 历史原文搜索：问宿主。DOM 里只有当前渲染的那一段，靠它搜不全。
  /** 只在最近这么多轮里搜与跳。一轮 = 你 + 助手 = 2 条消息。
   *  整个会话也能搜，但跳转要先往回扒历史，几十秒都到不了，收益不成比例。 */
  var RECENT_TURNS = 30;
  var RECENT_MESSAGES = RECENT_TURNS * 2;
  // 宿主按 profile 配置回来的轮数。轮数调大 = 搜索窗口更宽 + 要翻更多「加载更早」，
  // 落地更慢，所以超过 SLOW_TURNS 就明说一句，别让人以为卡死。
  var SLOW_TURNS = 60;
  function syncRecentTurns(n) {
    var v = Number(n);
    if (!(v >= 5) || !(v <= 200)) return; // NaN 也走这里，不依赖 isFinite
    v = Math.round(v);
    if (v === RECENT_TURNS) return;
    RECENT_TURNS = v;
    RECENT_MESSAGES = v * 2;
  }
  function slowHint() {
    return RECENT_TURNS > SLOW_TURNS ? "，已设 " + RECENT_TURNS + " 轮，轮数越大跳转越慢" : "";
  }

  function searchHistory(sessionId, query, title) {
    var q = String(query || "").trim();
    if (!q) return Promise.resolve({ hits: [], total: 0, done: true });
    var url = SEARCH_API + "?q=" + encodeURIComponent(q) + "&limit=200";
    if (sessionId) url += "&session=" + encodeURIComponent(sessionId);
    if (title) url += "&t=" + encodeURIComponent(title);
    return fetch(url, { headers: { accept: "application/json" } })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        // 会话识别失败时宿主返回空数组。只搜最近 30 轮本来就用不到会话 id，
        // 所以这里退化成「不指定会话」，让宿主自己取最新的那个文件。
        if (data && (data.sessionMissing || data.sessionMismatch) && sessionId) {
          var bare = SEARCH_API + "?q=" + encodeURIComponent(q) + "&limit=200";
          return fetch(bare, { headers: { accept: "application/json" } })
            .then(function (r2) { return r2.json(); })
            .then(function (d2) { d2.fallback = true; return d2; });
        }
        return data;
      })
      .then(function (data) {
        var all = (data && data.hits) || [];
        // 注意：响应的 total 是「命中条数」，indexed 才是「消息总数」。
        // 每条命中自带的 total 也是消息总数，与 ordinal 同一基准，优先用它。
        // 窗口由宿主按「用户提问数」算出（windowStart）：一轮 = 一次提问 + 它的所有回复。
        // 以前按消息条数算窗口，60 条只覆盖 8 轮左右，所以「三轮之前」的东西会被判成更早。
        var cutoff = Math.max(0, ((data && data.windowStart) || 1) - 1);
        var recent = cutoff > 0 ? all.filter(function (hit) { return hit.ordinal > cutoff; }) : all;
        // older = 全会话命中条数 − 最近窗口内的命中条数
        var older = Math.max(0, ((data && data.total) || 0) - recent.length);
        var hits = recent.slice(0, 60);
        // 兜底：万一 cutoff 没算出来（消息总数为 0），宁可全给也别造假
        if (!hits.length && all.length && msgCount === 0) hits = all.slice(0, 30);
        return {
          hits: hits.map(function (hit, i) {
            return {
              id: "hit-" + i + "-" + hit.ordinal,
              kind: "message",
              label: hit.snippet,
              detail: (hit.role === "user" ? "你" : "助手") + " · " + turnLabel(hit) + dupNote(hit),
              hit: Object.assign({}, hit, { windowStart: cutoff + 1 }),
            };
          }),
          total: data.total || 0,
          older: older,
          indexed: data.indexed || 0,
          done: data.done !== false,
          sessionMissing: !!data.sessionMissing,
          sessionMismatch: !!data.sessionMismatch,
          fallback: !!data.fallback,
          actualTitle: data.actualTitle || "",
        };
      })
      .catch(function (err) {
        record("search: " + ((err && err.message) || err));
        return { hits: [], total: 0, done: true };
      });
  }

  /** 先按原样搜；0 命中且查询里混着输入法残渣时，剥掉再搜一次。
   *  日志实证：组字期间提交的是「怎么一个wen't」这种串，宿主自然不会命中。 */
  function searchWithImeFix(sessionId, query) {
    return searchHistory(sessionId, query).then(function (res) {
      if (res.hits.length || !res.done) return res;      // 有命中或没读完：不折腾
      var clean = stripImeNoise(query);
      if (!clean || clean === query) return res;
      return searchHistory(sessionId, clean).then(function (res2) {
        if (!res2.hits.length) return res;
        res2.imeFix = clean;
        return res2;
      });
    });
  }

  // —— 跳转定位 ——
  // 页面上的文本是渲染后的纯文本，宿主给的是原始 Markdown（`**`、```、表格竖线都在），
  // 两者不能逐字比较。所以先用「第 N / M 条」按消息块直接定位，块数对不上才退化为词块匹配。

  function normalizeText(text) {
    return String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  // 已知的行类名（来自诊断日志的 samples）：一条消息 = 一个 flowItem / userRow。
  var ROW_SELECTOR = "[class*=flowItem],[class*=userRow],[class*=assistantRow],[class*=message]";

  /** 压扁：去掉所有标点、空白、Markdown 符号。原始 Markdown 与渲染文本压扁后几乎一致。 */
  function squash(text) {
    return String(text || "").replace(/[^0-9A-Za-z\u4e00-\u9fa5]+/g, "");
  }

  /** 顶层行元素：去掉互相嵌套的重复项，按 DOM 顺序（旧 → 新）。 */
  /** DSH 改版时会先坏在这里：选择器对不上、滚动层找不到。
   *  与其让人看到一句「跳转失败」，不如说清哪个环节对不上，好让对方直接贴进 issue。 */
  function domReport() {
    var box = null;
    try { box = conversationScroller(); } catch (err) { box = null; }
    var rows = 0;
    try { rows = box ? box.querySelectorAll(ROW_SELECTOR).length : 0; } catch (err) { rows = 0; }
    var port = null;
    try { port = findScrollport(); } catch (err) { port = null; }
    var missing = [];
    if (!box) missing.push("会话容器 [class*=conversationScroller]");
    if (box && !rows) missing.push("消息行 " + ROW_SELECTOR.slice(0, 40));
    if (!port) missing.push("滚动层（scrollHeight > clientHeight 的可写容器）");
    return { ok:missing.length === 0, rows:rows, port: port ? String(port.className || "").slice(0, 30) : "", missing:missing };
  }

  function domHintText() {
    var r = domReport();
    if (r.ok) return "";
    return "。页面结构对不上（缺 " + r.missing.join(" / ") + "，行数 " + r.rows + "），大概是 DSH 改版了，请带上这句反馈";
  }

  function topRows() {
    var box = conversationScroller();
    var out = [];
    if (!box) return out;
    var nodes = [];
    try { nodes = Array.prototype.slice.call(box.querySelectorAll(ROW_SELECTOR)); } catch (err) { return out; }
    for (var i = 0; i < nodes.length; i += 1) {
      var el = nodes[i];
      if (!hasSize(el)) continue;
      // querySelectorAll 是文档序：祖先一定排在子孙前面。
      // 所以只要「我的某个祖先行已经被收集」就说明我是嵌套项，直接跳过。
      // 旧实现用 out[j].contains(el) 加 filter 双向去重，1000 行时每次要几十万次 DOM 调用。
      var parent = el.parentElement;
      var owner = parent && parent.closest ? parent.closest(ROW_SELECTOR) : null;
      if (owner && box.contains(owner)) continue;
      out.push(el);
    }
    return out;
  }

  // 行文本压扁一次就够了：翻页循环里每轮都会重新比对，重复压扁 500 行纯属浪费。
  var rowTextCache = null;

  /** 只留内容字符：字母、数字、CJK。
   *  为什么还要这一层：squash 只压空白，会话文件里的原文带 Markdown 标记
   *  （**、`、>、[ ]( )、~、|、表格竖线），DOM 渲染后这些标记不存在，
   *  于是「32 字前缀」这种严格比对在带格式的长消息上必然失手——
   *  实测 reason=time-cap 且 rows=934 时目标行其实已经翻出来了，就是没认出来。 */
  function contentOnly(text) {
    return String(text || "").replace(/[^\p{L}\p{N}]+/gu, "");
  }

  function squashedRow(el) {
    if (!rowTextCache) rowTextCache = new WeakMap();
    var raw = String(el.textContent || "");
    var hit = rowTextCache.get(el);
    if (hit && hit.len === raw.length) return hit.text;
    var text = squash(raw);
    rowTextCache.set(el, { len: raw.length, text: text, content: contentOnly(text) });
    return text;
  }

  /** 同一行只算一次的内容指纹（Markdown 无关）。 */
  function contentRow(el) {
    if (!rowTextCache) rowTextCache = new WeakMap();
    var raw = String(el.textContent || "");
    var hit = rowTextCache.get(el);
    if (hit && hit.len === raw.length && typeof hit.content === "string") return hit.content;
    var text = squash(raw);
    var content = contentOnly(text);
    rowTextCache.set(el, { len: raw.length, text: text, content: content });
    return content;
  }

  /** 同一段文字出现多处时的说明。
   *  实测踩过：搜索的句子被我前一条消息原样复述过，面板按「最近优先」排，
   *  回车就落到复述上，用户看到的是「跳到我写的那条」，而不是原文。
   *  所以把「共几处、这是第几处、哪处最早」直接写在标签里，让用户能选。 */
  function dupNote(hit) {
    if (!hit || !hit.dupCount || hit.dupCount < 2) return "";
    if (hit.dupOldest) return " · 原文（同内容 " + hit.dupCount + " 处中最早）";
    return " · 同内容第 " + hit.dupRank + "/" + hit.dupCount + " 处，原文在第 " + hit.dupOldestOrdinal + " 条";
  }

  /** 会话列表是虚拟化的：DOM 只挂最近若干轮，行数远少于消息数（实测 3362 条消息 / 145 行）。
   *  行上带 data-chat-turn（该行属于第几轮），这是唯一可靠的锚点。
   *  DOM 的轮次编号与宿主的总轮数基准不同（实测 DOM 192 / 宿主 220），
   *  所以只能用「相对偏移」：目标轮 = DOM 最大轮 −（窗口轮数 − 命中轮次）。 */
  function domRowTurns(rows) {
    var out = [];
    for (var i = 0; i < rows.length; i += 1) {
      var t = Number(rows[i].getAttribute && rows[i].getAttribute("data-chat-turn"));
      if (Number.isFinite(t) && t > 0) out.push({ el: rows[i], t: t });
    }
    return out;
  }

  function targetDomTurn(hit, rows) {
    if (!hit || !hit.turn || !hit.turnCount) return 0;
    var list = domRowTurns(rows || topRows());
    if (!list.length) return 0;
    var max = 0;
    for (var i = 0; i < list.length; i += 1) if (list[i].t > max) max = list[i].t;
    var back = hit.turnCount - hit.turn;
    return max - back;
  }

  /** 按轮定位。返回：
   *   { row, via }  命中
   *   { keep: true } 目标轮还没挂载，需要继续往前加载
   *   null          这一轮压根没有 data-chat-turn（旧版应用），交给文本比对 */
  function rowByTurn(hit, key) {
    var rows = topRows();
    var list = domRowTurns(rows);
    if (!list.length) return null;
    var target = targetDomTurn(hit, rows);
    if (!target) return null;
    var sameTurn = [];
    var min = Infinity;
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].t < min) min = list[i].t;
      if (list[i].t === target) sameTurn.push(list[i].el);
    }
    if (!sameTurn.length) return min <= target ? { keep: true } : { keep: true };
    var byKey = matchRowByKey(key, sameTurn);
    if (byKey) return { row: byKey, via: "turn-match", target: target };
    // 同轮但文字对不上（长消息被截断/折叠）：落在该轮最后一段，位置就是对的
    return { row: sameTurn[sameTurn.length - 1], via: "turn", target: target };
  }


  /** 给人看的定位标签，以「轮」为单位。
   *  一轮 = 1 次真实提问 + 它后面的所有回复分片（实测中位 8 条、平均 13.9 条），
   *  所以「第 2213 / 2787 条」对人毫无意义，「第 18 / 30 轮」才有。
   *  宿主给 hit.turn（窗口内第几轮，30 = 最新）、hit.turnCount、hit.seg（该轮第几段）。 */
  function turnLabel(hit) {
    if (!hit) return "";
    if (hit.turn > 0) {
      var text = "第 " + hit.turn + " / " + (hit.turnCount || RECENT_TURNS) + " 轮";
      if (hit.seg > 1) text += "·该轮第 " + hit.seg + " 段";
      return text;
    }
    return "第 " + hit.ordinal + " / " + hit.total + " 条";
  }

  /** 按序号取行：页面行数与宿主总条数一致时，序号就是最可靠的定位依据。
   *  折叠渲染的消息（思考、工具调用摘要）textContent 里没有原文，文本比对一定会失手。 */
  function rowByOrdinal(ordinal, total, rows) {
    var list = rows || topRows();
    if (!total || !ordinal) return null;
    // 允许 2 条偏差：宿主统计与实际渲染的一条边界差异
    if (Math.abs(list.length - total) > 2) return null;
    if (ordinal < 1 || ordinal > list.length) return null;
    return list[ordinal - 1];
  }

  /** 整行比对：key 是压扁后的长前缀，只有整条消息都包含它才算命中。
   *  最小探测长度 32 字：24 字太短，两条不同消息共享同一段短前缀时会认错行。
   *  严格比对失手后再走「内容指纹」比对（剥掉 Markdown 标记），
   *  否则带格式的长消息永远匹配不上——实测 rows=934 已覆盖目标却报 time-cap。 */
  function matchRowByKey(key, only) {
    if (!key || key.length < 8) return null;
    var rows = only && only.length ? only : topRows();
    var i;
    for (var len = key.length; len >= Math.min(32, key.length); len -= 8) {
      var probe = key.slice(0, len);
      for (i = 0; i < rows.length; i += 1) {
        if (squashedRow(rows[i]).indexOf(probe) >= 0) return rows[i];
      }
    }
    // 内容指纹：16 字起步（再短就容易撞上无关行）
    var ck = contentOnly(key);
    if (ck.length >= 16) {
      for (var clen = Math.min(ck.length, 96); clen >= 16; clen -= 8) {
        var cprobe = ck.slice(0, clen);
        for (i = 0; i < rows.length; i += 1) {
          if (contentRow(rows[i]).indexOf(cprobe) >= 0) return rows[i];
        }
      }
    }
    return null;
  }

  /** 诊断用：有多少行「内容上」像目标，但严格比对没认出来。
   *  nearMiss=0 说明那段原文压根没渲染进 DOM（长消息截断），nearMiss>0 说明是比对太严。 */
  function countNearMisses(rows, key) {
    var ck = contentOnly(key);
    if (ck.length < 12) return { probe: "", hits: 0 };
    var probe = ck.slice(0, 12);
    var hits = 0;
    for (var i = 0; i < rows.length; i += 1) {
      if (contentRow(rows[i]).indexOf(probe) >= 0) hits += 1;
    }
    return { probe: probe, hits: hits };
  }

  function hasSize(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var rect = el.getBoundingClientRect();
    return rect.width > 8 && rect.height > 8;
  }

  /** 从命中文本往上找「一条消息」：优先行类名，其次「有尺寸且内容不爆炸」的祖先。 */
  function rowOf(textNode) {
    var el = textNode && textNode.parentElement;
    if (!el) return null;

    // 优先：最近的、有尺寸的行类名元素
    var named = el.closest ? el.closest(ROW_SELECTOR) : null;
    if (named && hasSize(named)) return named;

    // 其次：往上爬，但只接受有尺寸、且没有把大量别的消息包进来的祖先
    var cur = el;
    var best = null;
    for (var up = 0; up < 8 && cur && cur !== document.body; up += 1) {
      if (hasSize(cur)) {
        var len = String(cur.textContent || "").length;
        if (len <= 2400) best = cur;
        if (len > 2400) break;
      }
      cur = cur.parentElement;
    }
    return best;
  }

  /** 找含任一词块、且落在可见容器里的文本节点。 */
  function findTextNode(chunks) {
    if (!chunks.length) return null;
    var root = conversationScroller() || document.querySelector("[data-conversation-content]") || document.body;
    var walker;
    try { walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null); } catch (err) { return null; }
    var node = null;
    var skipped = 0;
    while ((node = walker.nextNode())) {
      var text = String(node.nodeValue || "");
      if (text.length < 2) continue;
      var lower = text.toLowerCase();
      var hit = false;
      for (var c = 0; c < chunks.length; c += 1) {
        if (lower.indexOf(chunks[c]) >= 0) { hit = true; break; }
      }
      if (!hit) continue;
      // 零尺寸（折叠的思考区、隐藏节点）直接跳过，别又把浮层画到空气里
      if (!hasSize(node.parentElement)) { skipped += 1; continue; }
      if (!rowOf(node)) { skipped += 1; continue; }
      return node;
    }
    if (skipped) record("findTextNode: 跳过 " + skipped + " 个零尺寸命中");
    return null;
  }

  /** 等行数真的变大，或到超时。比固定 sleep 可靠：一批历史的渲染时间不可预测。 */
  async function waitForRowGrowth(before, timeoutMs) {
    var waited = 0;
    while (waited < timeoutMs) {
      await sleep(60);
      waited += 60;
      if (topRows().length > before) return true;
    }
    return false;
  }

  /** 等子树真的变化，或到超时。比死等固定毫秒快得多。 */
  function waitForGrowth(node, timeoutMs) {
    return new Promise(function (resolve) {
      if (!node) { setTimeout(resolve, timeoutMs); return; }
      var finished = false;
      var obs = null;
      function finish() {
        if (finished) return;
        finished = true;
        try { if (obs) obs.disconnect(); } catch (err) { /* ignore */ }
        resolve();
      }
      try {
        obs = new MutationObserver(finish);
        obs.observe(node, { childList: true, subtree: true });
      } catch (err) { /* 没有 MutationObserver 就退回定时 */ }
      setTimeout(finish, timeoutMs);
    });
  }

  /** 只找出「比 pivot 更旧」的行，也就是刚被插进来的那批。 */
  function rowsBefore(rows, pivot) {
    if (!pivot) return rows;
    for (var i = 0; i < rows.length; i += 1) {
      if (rows[i] === pivot) return rows.slice(0, i);
    }
    return rows;
  }

  /** 列表是「加载更早」式分页：找到那个按钮就点掉。 */
  function clickLoadEarlier() {
    var nodes = [];
    try { nodes = Array.prototype.slice.call(document.querySelectorAll("button,[role=button]")); } catch (err) { return false; }
    for (var i = 0; i < nodes.length; i += 1) {
      var text = String(nodes[i].textContent || "").trim();
      if (!text || text.length > 12) continue;
      if (text.indexOf("加载更早") < 0 && text.indexOf("Load earlier") < 0 && text.indexOf("更早") < 0) continue;
      try { nodes[i].click(); return true; } catch (err) { /* ignore */ }
    }
    return false;
  }

  /** 页面上的行元素（用诊断得到的类名），只用于诊断与计数。 */
  function rowElements() {
    var box = conversationScroller();
    var out = [];
    if (!box) return out;
    var nodes = [];
    try { nodes = Array.prototype.slice.call(box.querySelectorAll(ROW_SELECTOR)); } catch (err) { return out; }
    for (var i = 0; i < nodes.length; i += 1) {
      var el = nodes[i];
      if (!hasSize(el)) continue;
      out.push(el);
    }
    return out;
  }

  /** 把 needle 切成可比较的词块：Markdown 符号没了，剩下的文字还在。 */
  function needleChunks(needle) {
    var plain = String(needle || "").replace(/^…|…$/g, "");
    var parts = plain.split(/[^0-9A-Za-z\u4e00-\u9fa5_\-\/\\.]+/);
    var chunks = [];
    for (var i = 0; i < parts.length; i += 1) {
      var part = parts[i].trim();
      if (part.length < 2) continue;
      chunks.push(part.toLowerCase());
    }
    // 中文没有空格分隔符，一整句会变成一个巨块，而渲染后的文本几乎不可能整句相等。
    // 给长块补几片窗口，兜底匹配才有机会命中。
    var expanded = [];
    for (var c = 0; c < chunks.length; c += 1) {
      var chunk = chunks[c];
      expanded.push(chunk);
      if (chunk.length > 16) {
        expanded.push(chunk.slice(0, 12));
        expanded.push(chunk.slice(Math.floor((chunk.length - 12) / 2), Math.floor((chunk.length - 12) / 2) + 12));
        expanded.push(chunk.slice(chunk.length - 12));
      }
    }
    expanded.sort(function (x, y) { return y.length - x.length; });
    return expanded.slice(0, 6);
  }

  /** DSH 自己的滚动容器就带这个标记，别再从任意祖先去猜 overflow。 */
  function conversationScroller() {
    try {
      var el = document.querySelector("[data-conversation-scroll]");
      if (el) return el;
    } catch (err) { /* ignore */ }
    return null;
  }

  // 连按 Alt+↑↓ 会并发起多次跳转，翻页循环最长 60 轮，两个任务会互相抢滚动位置。
  // 令牌递增后旧任务自己退出，只有最后发起的那个能落地。
  var jumpToken = 0;

  /** 分页是「往上追加」：DOM 里的行是消息序列的最后一段，连续且按顺序。
   *  但 rows 是**尾部切片**，不是全量——切片覆盖第 total-L+1 … total 条。
   *  所以局部下标必须是 ordinal - (total - L + 1)，不是 ordinal-1。
   *  旧写法只在 L === total 时才碰巧正确；其余情况取到 undefined → 返回 null →
   *  永远退化到纯文本比对，日志里的 key-not-found 一大批就是这么产生的。 */
  var lastOrdinalIndex = -1;

  function rowByOrdinalTail(ordinal, total, rows, key) {
    lastOrdinalIndex = -1;
    if (!rows || !rows.length || !total || !ordinal) return null;
    if (rows.length < total - ordinal + 1) return null;   // 还没加载到那一条
    var idx = ordinal - (total - rows.length + 1);
    var prefix = String(key || "").slice(0, 16);
    var cprefix = contentOnly(key).slice(0, 16);
    // DOM 行数与消息条数并非严格 1:1（工具调用被折叠、长消息被拆行），
    // 所以下标会小幅漂移：以 idx 为中心试 ±3 行，命中前缀的才算数。
    var offsets = [0, -1, 1, -2, 2, -3, 3];
    for (var k = 0; k < offsets.length; k += 1) {
      var j = idx + offsets[k];
      if (j < 0 || j >= rows.length) continue;
      var cand = rows[j];
      if (!cand) continue;
      var okStrict = prefix && squashedRow(cand).indexOf(prefix) >= 0;
      // 严格前缀失手时，用内容指纹再确认一次（带 Markdown 的原文只能这么认）
      var okContent = !okStrict && cprefix.length >= 8 && contentRow(cand).indexOf(cprefix) >= 0;
      if (!okStrict && !okContent) continue;
      lastOrdinalIndex = j;
      return cand;
    }
    return null;
  }

  /** 严格文本搜索：只认最长的那个词块（且 ≥10 字），并要求它所在的行里还能找到 key 前缀。
   *  宽松版（任一词块命中）在长会话里几乎必然误命中，第 0 轮就能撞上无关段落。 */
  function strictTextRow(chunks, key) {
    if (!chunks || !chunks.length) return null;
    var longest = chunks[0];
    if (!longest || longest.length < 10) return null;
    var prefix = String(key || "").slice(0, 16);
    var root = conversationScroller() || document.querySelector("[data-conversation-content]") || document.body;
    var walker;
    try { walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null); } catch (err) { return null; }
    var node = null;
    while ((node = walker.nextNode())) {
      var text = String(node.nodeValue || "");
      if (text.length < longest.length) continue;
      if (text.toLowerCase().indexOf(longest) < 0) continue;
      var holder = rowOf(node);
      if (!holder) continue;
      if (prefix && squashedRow(holder).indexOf(prefix) < 0) continue;
      if (!hasSize(node.parentElement)) continue;
      return holder;
    }
    return null;
  }

  /** 在窗口化列表里往历史方向走，边走边比对，直到出现目标或走到最早。
   *  窗口化渲染下 DOM 只有视口附近二十来行，所以「翻页找文本」必须靠推动窗口，
   *  而不是假设全量都已渲染。判据是首行文本或 scrollHeight 变了 = 窗口真的动了。 */
  /** 持续往上加载，直到目标序号被覆盖，或连续多轮不再新增。
   *  判据从「单轮内是否有变化」改成「行数是否还在涨」，因为加载一批比一轮的等待更久。
   *  行数是尾部连续段，所以一旦够数就能按序号直取，不依赖文本匹配。 */
  /** 定位最近窗口里的目标行。
   *  原则：先滚到最新端（最近的命中必然已渲染），只有真找不到才触发「加载更早」，且最多 4 批。
   *  上一版不断归零 scrollTop，导致对话区一直卡在「加载更早」。 */
  async function walkBackForHit(hit, key, myToken, onProgress) {
    var port = findScrollport() || conversationScroller();
    if (!port) return { row: null, rounds: 0, via: "no-port" };

    var need = Math.max(0, (hit.total || 0) - (hit.ordinal || 0) + 1);
    // 兜底：这条命中比窗口还旧（列表过滤没拦住时），直接说清楚，别去磨加载
    var winStart = hit.windowStart || 1;
    if (hit.total && hit.ordinal < winStart) {
      if (!quiet && toastFn) toastFn(turnLabel(hit) + " 在更早的位置，已超出快速定位范围（只跳最近 " + RECENT_TURNS + " 轮）");
      beacon("jump-skip", { ordinal: hit.ordinal, total: hit.total, turn: hit.turn, need: need, reason: "out-of-window" });
      return false;
    }
    // 30 轮最远可能两百多条消息，按每批约 15 行留足余量
    var MAX_LOADS = 60;
    // 预算怎么定出来的：实测每批「加载更早」约换来 37 行、耗时约 1.3 秒。
    // 30 轮窗口最早的一条离底部可能有 800 条消息（约 21 批），旧版 15 秒预算
    // 只够 19 批，正好差一点 —— 日志里 reason=time-cap loads=19 就是这么来的。
    // 45 秒 + 一批点多次（stride）把这个边界推到窗口外沿还有余量。
    var JUMP_BUDGET_MS = 45000;
    var deadline = Date.now() + JUMP_BUDGET_MS;
    var loads = 0;
    var rounds = 0;
    var flat = 0;
    var trace = [];
    // 目标越远，一批里多点几次按钮，把「一次往返」的等待成本摊薄。
    // 应用可能在加载中就忽略后续点击，所以还要看实际收益，收益不对就退回单点。
    var stride = need > 300 ? 3 : need > 120 ? 2 : 1;
    var perPageRows = 0;

    // 1) 先到最新端：这一步不触发加载，只把尾部渲染出来
    try { port.scrollTop = port.scrollHeight; } catch (err) { /* ignore */ }
    await sleep(140);

    while (true) {
      if (myToken !== jumpToken) return { row: null, rounds: rounds, aborted: true, trace: trace };

      var rows = topRows();

      var byOrdinal = rowByOrdinalTail(hit.ordinal, hit.total, rows, key);
      if (byOrdinal) return { row: byOrdinal, rounds: rounds, loads: loads, via: "ordinal-tail", trace: trace, rows: rows.length };

      var byKey = matchRowByKey(key, rows);
      if (byKey) return { row: byKey, rounds: rounds, loads: loads, via: "row-window", trace: trace, rows: rows.length };

      // 2.5) 只有「行数 ≈ 消息数」时才敢用序号近似：虚拟化列表里行数是几十上百，
      //      消息数是几千，拿总条数减行数算下标得到的完全是别的位置（实测跳到第 138 行、目标不在那儿）。
      var coverageOk = (hit.total || 0) > 0 && rows.length >= (hit.total || 0) * 0.9;
      if (coverageOk && rows.length >= (hit.total || 0) - hit.ordinal + 1) {
        var approxIdx = hit.ordinal - ((hit.total || 0) - rows.length + 1);
        if (approxIdx >= 0 && approxIdx < rows.length) {
          trace.push({ r: rounds, approx: approxIdx, rows: rows.length, near: countNearMisses(rows, key) });
          return { row: rows[approxIdx], rounds: rounds, loads: loads, via: "ordinal-approx", trace: trace, rows: rows.length };
        }
      }

      // 1.6) 按轮定位：虚拟化列表里行 ≠ 消息，序号换算一定错；
      //      data-chat-turn 才是可靠锚点。目标轮没挂载就继续往前加载。
      var byTurn = rowByTurn(hit, key);
      if (byTurn && byTurn.row) {
        trace.push({ r: rounds, turn: byTurn.target, rows: rows.length, via: byTurn.via });
        return { row: byTurn.row, rounds: rounds, loads: loads, via: byTurn.via, trace: trace, rows: rows.length };
      }

      // 2) 只按两个硬条件收手：批数上限、或真的没得加载了。
      //    旧版这里拿 need（消息条数）跟 rows.length + MAX_LOADS*20（DOM 行数）比，
      //    单位根本不是一回事：20 行 + 4 批 = 100 就把 need=107 判成 too-old，
      //    实际才加载了 0 批。日志里 reason=too-old loads=0 就是这么假报出来的。
      if (loads >= MAX_LOADS) {
        trace.push({ r: rounds, rows: rows.length, need: need, loads: loads });
        return { row: null, rounds: rounds, loads: loads, via: "load-cap", trace: trace, rows: rows.length };
      }
      if (Date.now() > deadline) {
        trace.push({ r: rounds, rows: rows.length, need: need, loads: loads, ms: JUMP_BUDGET_MS });
        return { row: null, rounds: rounds, loads: loads, via: "time-cap", trace: trace, rows: rows.length };
      }

      // 3) 触发「加载更早」。这里踩过两个坑：
      //    ① clickLoadEarlier() 早就写好了但从来没被调用（死代码），分页全靠 scrollTop 赋值；
      //    ② 只写一次 scrollTop=0 是空操作——它本来就是 0，赋值不派发 scroll 事件，
      //       分页永远不会被触发。实测 trace 就是 loads=1,2 而 rows 一直不变，然后被误判 exhausted。
      //    所以：有按钮就点按钮；没有就「抖动」滚动（0 → 60 → 0）让事件真的发生。
      var rowsBefore = rows.length;
      var clickedAny = false;
      for (var s = 0; s < stride; s += 1) {
        var clickedOne = clickLoadEarlier();
        if (clickedOne) clickedAny = true;
        else if (s === 0) {
          try {
            port.scrollTop = 0;
            port.scrollTop = 60;
            port.scrollTop = 0;
          } catch (err) { /* ignore */ }
          try { port.dispatchEvent(new Event("scroll", { bubbles: true })); } catch (err) { /* ignore */ }
        }
        if (stride > 1) await sleep(110);
      }
      loads += stride;
      rounds += 1;
      // 一批可能要几百毫秒：轮询到真的长出新行为止，别用固定 60ms 死等
      await waitForRowGrowth(rowsBefore, 1600);
      var rowsAfter = topRows().length;
      if (trace.length < 6) trace.push({ r: rounds, rows: rowsAfter, need: need, loads: loads, clicked: clickedAny, stride: stride });
      var grew = rowsAfter - rowsBefore;
      if (grew > 0) {
        // 一次往返实际换来多少行：用来判断 stride 有没有白点
        perPageRows = Math.max(perPageRows, Math.round(grew / stride));
        if (stride > 1 && grew < stride * Math.max(6, perPageRows * 0.5)) {
          trace.push({ r: rounds, strideDowngrade: stride, grew: grew, perPageRows: perPageRows });
          stride = 1; // 多点没换来对应收益，说明应用加载中会忽略点击
        }
      }
      // 连续三批都没有新行才算到最早处（慢批次容易看起来像「没涨」）
      if (rowsAfter <= rowsBefore) {
        flat += 1;
        if (flat >= 3) {
          trace.push({ r: rounds, exhausted: true, rows: rowsAfter, need: need, loads: loads });
          return { row: null, rounds: rounds, loads: loads, via: "exhausted", trace: trace, rows: rowsAfter };
        }
      } else {
        flat = 0;
      }
      if (onProgress) onProgress(loads, rowsAfter, need);
    }
  }

  async function jumpToHit(hit, toastFn, quiet) {
    var myToken = (jumpToken += 1);
    var key = squash(hit.needle).slice(0, 120);
    var chunks = needleChunks(hit.needle);
    var label = turnLabel(hit);
    var scroller = conversationScroller();

    // 1) 先按序号：页面行数 == 总条数时，rows[ordinal-1] 就是它
    var row = rowByOrdinal(hit.ordinal, hit.total);
    if (row) {
      await revealEl(row, toastFn, quiet, chunks, label);
      beacon("jump-hit", { via: "ordinal-rows", ordinal: hit.ordinal, total: hit.total, rows: topRows().length });
      return true;
    }

    // 2) 整行比对：已渲染的行里有没有这条消息（不依赖滚动位置）
    row = matchRowByKey(key);
    if (row) {
      await revealEl(row, toastFn, quiet, chunks, label);
      beacon("jump-hit", { via: "row-match", ordinal: hit.ordinal, total: hit.total, rows: topRows().length });
      return true;
    }

    if (!scroller) {
      beacon("jump-miss", { reason: "no-scroller", key: key.slice(0, 40), dom: domReport() });
      if (!quiet && toastFn) toastFn("没找到可滚动的对话区" + domHintText());
      return false;
    }

    // 3) 窗口化列表：反复归零 scrollTop 把历史窗口一批批往前推，边推边比对
    var walked = await walkBackForHit(hit, key, myToken, function (batches, loadedRows, need) {
      if (!quiet && toastFn && batches % 3 === 1) {
        toastFn("正在往回加载历史 " + batches + " 批（页面 " + loadedRows + " 行，目标 " + turnLabel(hit) + "）…");
      }
    });
    if (walked.aborted) {
      beacon("jump-aborted", { ordinal: hit.ordinal, round: walked.rounds });
      return false;
    }
    if (walked.row) {
      await revealEl(walked.row, toastFn, quiet, chunks, label);
      if (!quiet && toastFn && walked.via === "ordinal-approx") {
        toastFn(label + " · 已按序号定位（这行文字与原文有出入，可能差一两条）");
      }
      beacon("jump-hit", {
        via: walked.via,
        ordinal: hit.ordinal,
        total: hit.total,
        rounds: walked.rounds,
        rows: topRows().length,
        idx: lastOrdinalIndex,
        trace: walked.trace || [],
      });
      return true;
    }
    // 4) 退路：严格文本搜索（只认最长词块 + 行内 key 前缀）
    var strictRow = strictTextRow(chunks, key);
    if (strictRow) {
      await revealEl(strictRow, toastFn, quiet, chunks, label);
      beacon("jump-hit", { via: "strict-text", ordinal: hit.ordinal, rounds: walked.rounds });
      return true;
    }

    beacon("jump-miss", {
      reason: walked.via || "key-not-found",
      loads: walked.loads || 0,
      rounds: walked.rounds,
      trace: walked.trace || [],
      ordinal: hit.ordinal,
      total: hit.total,
      rows: topRows().length,
      // 诊断关键：覆盖到了没有？内容上像不像？区分「没翻到」和「翻到了但没认出」
      coverage: (hit.total || 0) - topRows().length + 1,
      near: countNearMisses(topRows(), key),
      key: key.slice(0, 60),
      chunks: chunks,
      scrollHeight: scroller.scrollHeight,
    });
    if (!quiet && toastFn) {
      if (walked.via === "exhausted") {
        toastFn("已经翻到本会话最早处，" + turnLabel(hit) + " 仍在更早之前");
      } else if (walked.via === "time-cap") {
        toastFn("翻历史超过 45 秒，先停下（已加载 " + (walked.loads || 0) + " 批，页面 " + topRows().length + " 行）——目标还在更早的位置");
      } else if (walked.via === "load-cap") {
        toastFn("加载了 " + (walked.loads || 0) + " 批历史仍未命中，放弃以免卡住");
      } else {
        toastFn("没找到这条消息（页面上 " + topRows().length + " 行）");
      }
    }
    return false;
  }

  // —— 滚动容器探测 ——
  // 有些容器报告 scrollHeight/clientHeight，但 scrollTop 赋值无效（外面套了 overflow:hidden，
  // 真正滚的是内层元素）。所以不能靠属性猜，必须实测：赋值 → 读回 → 看是否变化。
  var scrollportCache = null;

  function canScroll(el) {
    if (!el) return false;
    if (el.scrollHeight <= el.clientHeight + 8) return false;
    // 无障碍隐藏元素（visuallyHidden / sr-only）也能通过赋值测试，但滚它没有任何视觉效果，必须排除
    if (/visuallyHidden|visually-hidden|sr-only|screenReader/i.test(String(el.className || ""))) return false;
    if (el.clientHeight < 80) return false;
    var box = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    if (!box || box.width < 80 || box.height < 80) return false;
    var prev = el.scrollTop;
    var moved = false;
    // 先往后滚 40；已经在最底部时这个赋值会被 clamp 成同一个值（moved=false），
    // 于是「已到底部」被误判成「不可滚动」——从底部起跳会直接报 no-port。所以要反向再试一次。
    try { el.scrollTop = prev + 40; moved = el.scrollTop !== prev; } catch (err) { return false; }
    if (!moved) {
      try { el.scrollTop = Math.max(0, prev - 40); moved = el.scrollTop !== prev; } catch (err) { return false; }
    }
    try { el.scrollTop = prev; } catch (err) { /* ignore */ }
    return moved;
  }

  function findScrollport() {
    if (scrollportCache && scrollportCache.isConnected && canScroll(scrollportCache)) return scrollportCache;
    scrollportCache = null;

    var seeds = [];
    var root = null;
    try { root = document.querySelector("[data-conversation-scroll]"); } catch (err) { root = null; }
    if (!root) { try { root = document.querySelector("[data-conversation-content]"); } catch (err) { root = null; } }
    if (!root) return null;

    // 候选：自身 + 所有后代（6 层内）+ 祖先（4 层）
    seeds.push(root);
    var desc = [];
    try { desc = Array.prototype.slice.call(root.querySelectorAll("*")); } catch (err) { desc = []; }
    for (var i = 0; i < desc.length && i < 3000; i += 1) seeds.push(desc[i]);
    var up = root.parentElement;
    for (var u = 0; u < 4 && up; u += 1) { seeds.push(up); up = up.parentElement; }

    var writable = [];
    for (var k = 0; k < seeds.length; k += 1) {
      var el = seeds[k];
      // 廉价预筛：压根不可滚的直接跳过，避免对上千个节点做赋值探测
      if (!el || el.scrollHeight <= el.clientHeight + 8) continue;
      if (canScroll(el)) writable.push(el);
    }
    if (!writable.length) return null;

    // 最深的那个最可能是真正的滚动层
    writable.sort(function (a, b) { return b.scrollHeight - a.scrollHeight; });
    scrollportCache = writable[0];
    beacon("scrollport", {
      cls: String(scrollportCache.className || "").slice(0, 44),
      scrollHeight: scrollportCache.scrollHeight,
      clientHeight: scrollportCache.clientHeight,
      candidates: writable.length,
    });
    return scrollportCache;
  }

  /** 用合成 wheel 事件滚（应用里有 wheel → scrollport.scrollBy 的处理逻辑）。 */
  function wheelScroll(el, deltaY) {
    try {
      var ev = new WheelEvent("wheel", { deltaY: deltaY, bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      return true;
    } catch (err) {
      return false;
    }
  }

  /** 元素在视口里的真实状态。ratio 是「可见高度 / 较小的那一边」，
   *  所以比视口还高的行也能算出有意义的值（原来的 bottom < 视口 判定对高行永远不成立）。 */
  function viewportInfo(el) {
    var vh = window.innerHeight || 900;
    var r = el.getBoundingClientRect();
    var h = Math.max(1, r.height || (r.bottom - r.top));
    var visible = Math.min(r.bottom, vh) - Math.max(r.top, 0);
    var denom = Math.min(h, vh);
    return { rect: r, vh: vh, height: h, visible: visible, ratio: visible / denom };
  }

  /** 到位判定：普通行要完整进视口；超高行只要铺满大部分视口且上边缘没跑太远。 */
  function isInView(el) {
    var info = viewportInfo(el);
    if (info.height >= info.vh - 40) {
      return info.ratio > 0.7 && info.rect.top > -info.height * 0.6 && info.rect.top < info.vh * 0.5;
    }
    return info.rect.top >= 0 && info.rect.bottom <= info.vh - 4;
  }

  /** 在某个行里定位命中片段，返回 { el, rect } —— 用来画一个精确的小黄框。
   *  squashed 长度不变，所以能直接用词块在文本节点里 indexOf。 */
  function focusBoxInRow(row, chunks) {
    if (!row || !chunks || !chunks.length) return null;
    var walker;
    try { walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, null); } catch (err) { return null; }
    var node = null;
    while ((node = walker.nextNode())) {
      var text = String(node.nodeValue || "");
      if (text.length < 2) continue;
      var lower = text.toLowerCase();
      for (var c = 0; c < chunks.length; c += 1) {
        var at = lower.indexOf(chunks[c]);
        if (at < 0) continue;
        var span = Math.max(1, Math.min(chunks[c].length, text.length - at));
        var range = document.createRange();
        try { range.setStart(node, at); range.setEnd(node, at + span); } catch (err) { continue; }
        var rect = range.getBoundingClientRect();
        if (!rect || (rect.width < 4 && rect.height < 4)) continue;
        var holder = node.parentElement;
        if (!holder) continue;
        // 让浮动框贴在片段所在行的高度上：向上取到 rect 顶部，高度只覆盖这一行文字
        return { el: holder, rect: rect };
      }
    }
    return null;
  }

  /** 候选滚动容器：内容滚动器 + DSH 自己的滚动宿主，都试一遍。
   *  实测只有 scrollBody 的 scrollTop 会响应写入，但保留宿主作为备选，
   *  万一将来 DOM 结构变了还能自愈。 */
  function scrollPorts() {
    var out = [];
    var body = findScrollport();
    if (body) out.push(body);
    var host = null;
    try { host = document.querySelector("[data-conversation-scroll]"); } catch (err) { host = null; }
    if (host && out.indexOf(host) < 0) out.push(host);
    var scroller = conversationScroller();
    if (scroller && out.indexOf(scroller) < 0) out.push(scroller);
    return out;
  }

  /** 把元素滚到视口中间；返回实际用的手段与 trace，便于验证。
   *  教训一：一次性设几万像素外，平台会钳回原处。
   *  教训二：相对推进会被滚动补偿吃掉（实测只剩 4%），所以每帧复写同一绝对目标。 */
  async function scrollElementIntoView(el) {
    var viewport = window.innerHeight || 900;
    var trace = [];
    function rectOf() { return el.getBoundingClientRect(); }
    function inView() { return isInView(el); }
    function note(stage, port, before, after, extra) {
      if (trace.length >= 10) return;
      var r = rectOf();
      trace.push({
        stage: stage,
        port: port && port.className ? String(port.className).slice(0, 24) : "-",
        from: Math.round(before),
        to: Math.round(after),
        top: Math.round(r.top),
        sh: port ? port.scrollHeight : -1,
        note: extra || "",
      });
    }

    if (inView()) {
      return { method: "already-visible", top: Math.round(rectOf().top), steps: 0, trace: trace };
    }

    // 第一手：浏览器自己找滚动祖先，近距离最省事
    try { el.scrollIntoView({ block: "center" }); } catch (err) { /* ignore */ }
    await sleep(90);
    if (inView()) {
      return { method: "scrollIntoView", top: Math.round(rectOf().top), steps: 0, trace: trace };
    }

    var ports = scrollPorts();
    if (!ports.length) return { method: "no-port", top: Math.round(rectOf().top), steps: 0, trace: trace };

    var frames = 0;
    var switched = 0;
    var port = ports[0];
    var target = 0;

    while (frames < 150) {
      if (inView()) {
        return {
          method: switched ? "absolute-switched" : "absolute",
          top: Math.round(rectOf().top),
          steps: frames,
          contentPos: Math.round(rectOf().top + port.scrollTop),
          trace: trace,
        };
      }
      // 目标 = 元素的「内容坐标」减去半个视口。内容坐标在滚动下不变，可反复使用。
      var contentPos = rectOf().top + port.scrollTop;
      // 超高行不居中：居中会让命中片段落到视口外，改成把行顶放到视口上方 15% 处
      var offset = rectOf().height >= viewport - 40 ? viewport * 0.15 : viewport / 2;
      target = Math.max(0, Math.min(port.scrollHeight - port.clientHeight, contentPos - offset));
      var before = port.scrollTop;
      port.scrollTop = target;
      var after = port.scrollTop;
      if (frames < 6) note("abs", port, before, after, Math.abs(target - after) > 2 ? "钳制" : "");

      if (Math.abs(after - target) > 2 && switched < ports.length - 1) {
        // 写不到目标值：这个容器不对，换下一个候选
        switched += 1;
        note("switch", ports[switched], before, after, "写不到 " + Math.round(target));
        port = ports[switched];
        continue;
      }
      await sleep(16);
      frames += 1;
    }

    // 绝对复写 150 帧仍不到：再用合成 wheel 推一轮（应用自己的滚轮通路）
    var p = rectOf().top - viewport / 2;
    for (var w = 0; w < 40 && !inView(); w += 1) {
      wheelScroll(port, Math.max(-2400, Math.min(2400, p)));
      await sleep(40);
      p = rectOf().top - viewport / 2;
      if (w < 4) note("wheel", port, port.scrollTop, port.scrollTop, "top " + Math.round(rectOf().top));
    }

    try { el.scrollIntoView({ block: "center" }); } catch (err) { /* ignore */ }
    await sleep(140);
    return {
      method: inView() ? "wheel-retry" : "failed",
      top: Math.round(rectOf().top),
      steps: frames,
      contentPos: Math.round(rectOf().top + port.scrollTop),
      trace: trace,
    };
  }

  // 滚到某个元素，并在它上面画一个独立浮层标记。
  // 不依赖目标元素自身的样式（React 重渲染会把内联样式抹掉），也不依赖容器层级。
  function visibleIn(rect, scrollerRect) {
    if (!rect) return false;
    var top = scrollerRect ? scrollerRect.top : 0;
    var bottom = scrollerRect ? scrollerRect.bottom : (window.innerHeight || 900);
    return rect.bottom > top + 4 && rect.top < bottom - 4;
  }

  /** 等命令面板从 DOM 上消失。React 卸载是异步的，close() 之后立刻画框会压到面板上。 */
  async function waitOverlayGone(timeoutMs) {
    var limit = timeoutMs || 320;
    var waited = 0;
    while (waited < limit) {
      var overlay = null;
      try { overlay = document.querySelector(".dshc-overlay"); } catch (err) { overlay = null; }
      if (!overlay) return true;
      await sleep(20);
      waited += 20;
    }
    return false;
  }

  /** 画黄框。rect 可以显式给（命中片段的精确矩形）；不给就从元素本身取。
   *  超高行只框顶部三行高度的窄条，整行 1000px 的框看不出命中在哪。 */
  function markElement(el, label, rect) {
    if (!el || !el.getBoundingClientRect) return null;
    // 面板还开着就不画：黄框挂在 body 上，会压过半透明遮罩和面板本体，
    // 看起来就像「框浮在面板上面」。
    try {
      if (document.querySelector(".dshc-overlay")) return null;
    } catch (err) { /* ignore */ }
    var box = rect;
    if (!box) {
      var own = el.getBoundingClientRect();
      var vh = window.innerHeight || 900;
      var height = Math.min(own.height, Math.max(28, Math.min(76, vh * 0.12)));
      box = { left: own.left, top: own.top, width: own.width, height: height };
    }
    if (!box || (box.width === 0 && box.height === 0)) return null;
    var div = document.createElement("div");
    div.className = "dshc-mark";
    div.style.left = Math.round(box.left - 4) + "px";
    div.style.top = Math.round(box.top - 4) + "px";
    div.style.width = Math.round(box.width + 8) + "px";
    div.style.height = Math.round(box.height + 8) + "px";
    if (label) {
      var tag = document.createElement("div");
      tag.className = "dshc-mark-tag";
      tag.textContent = label;
      div.appendChild(tag);
    }
    document.body.appendChild(div);
    setTimeout(function () {
      div.style.opacity = "0";
      setTimeout(function () {
        try { div.remove(); } catch (err) { /* ignore */ }
      }, 320);
    }, 2600);
    return box;
  }

  /** 滚到某个元素并标出命中。
   *  chunks/label 由 jumpToHit 传进来：chunks 用来在行内定位命中片段的精确矩形，
   *  label 写在黄框上让你能核对该不该是这个。
   *  文案判断看「实际是否可见」，不是看用了哪种滚动手段。 */
  /** 最近一次跳转的目标行：自检拿它当样本，省掉「先搜一次再诊断」。 */
  var lastJumpEl = null;

  async function revealEl(el, toastFn, quiet, chunks, label) {
    if (!el || !el.isConnected) {
      if (toastFn) toastFn("那句话已经不在页面上了，再搜一次");
      return false;
    }
    lastJumpEl = el;
    var how = await scrollElementIntoView(el);
    await sleep(60);

    // 行太高时命中片段可能还在视口外或贴着边缘：按片段的精确矩形再对齐。
    // 旧条件只看「完全出屏」，于是 1000+px 的长消息被判成 already-visible，
    // 命中那句就留在屏幕边缘（实测 height:1029 / ratio:0.85 那次）。
    var focus = focusBoxInRow(el, chunks);
    if (focus && !quiet) {
      // 用「滚动容器」而不是 window.innerHeight：应用是右侧滚动区，window 全高会把
      // 屏幕外的矩形也判成「在中间」。实测长消息 1579px 时命中句落在屏幕上方之外。
      var port0 = findScrollport();
      var box0 = port0 ? port0.getBoundingClientRect() : { top: 0, bottom: window.innerHeight || 900, height: window.innerHeight || 900 };
      var fr = focus.rect;
      var bandTop = box0.top + box0.height * 0.15;
      var bandBottom = box0.top + box0.height * 0.55;
      if (fr.top < bandTop || fr.bottom > bandBottom) {
        try { focus.el.scrollIntoView({ block: "center" }); } catch (err) { /* ignore */ }
        await sleep(150);
        focus = focusBoxInRow(el, chunks) || focus;
      }
    }

    // 面板还在（Alt+↑↓ 预览）就别画框，只把页面滚到位
    var overlayGone = await waitOverlayGone(quiet ? 0 : 320);
    // 等遮罩的这段时间布局可能又动了，画之前重算一次片段矩形
    if (chunks && chunks.length) focus = focusBoxInRow(el, chunks) || focus;
    var info = viewportInfo(el);
    var painted = overlayGone ? markElement(focus ? focus.el : el, label, focus ? focus.rect : null) : null;
    var port = findScrollport();
    var focusVisible = false;
    if (focus) {
      var fr2 = focus.rect;
      var vh2 = window.innerHeight || 900;
      focusVisible = fr2.bottom > 0 && fr2.top < vh2;
    }
    var landed = isInView(el) || focusVisible;
    beacon("reveal", {
      ok: !!painted,
      landed: landed,
      method: how.method,
      steps: how.steps == null ? -1 : how.steps,
      trace: how.trace || [],
      contentPos: how.contentPos == null ? -1 : how.contentPos,
      overlayGone: overlayGone,
      top: Math.round(info.rect.top),
      focusHeight: focus ? Math.round(focus.rect.height) : -1,
      height: Math.round(info.height),
      ratio: Math.round(info.ratio * 100) / 100,
      inView: landed,
      focused: !!focus,
      portCls: port ? String(port.className || "").slice(0, 30) : "none",
      scrollTop: port ? Math.round(port.scrollTop) : -1,
      scrollHeight: port ? port.scrollHeight : -1,
      text: String((focus ? focus.el.textContent : el.textContent) || "").replace(/\s+/g, " ").slice(0, 30),
    });
    if (!quiet && toastFn) {
      var head = String((focus ? focus.el.textContent : el.textContent) || "").replace(/\s+/g, " ").trim().slice(0, 16);
      if (landed) {
        toastFn((label ? label + " · " : "") + (head || "已定位"));
      } else {
        toastFn("找到了 " + (label || "目标") + "，但没能滚进可视区");
      }
    }
    return true;
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  window.__ModuleLoader__.load({
    id: 'dsh-command',
    factory: function (require) {
      var React = require('react');
      var h = React.createElement;
      var useState = React.useState;
      var useEffect = React.useEffect;
      var useRef = React.useRef;
      var useMemo = React.useMemo;
      var useCallback = React.useCallback;

      var STYLE_ID = 'dsh-command-style';
      var CSS = ''
        + '.dshc-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;justify-content:center;'
        + 'align-items:flex-start;padding-top:14vh;background:rgba(9,11,15,.42);backdrop-filter:blur(2px);}'
        + '.dshc-panel{width:min(640px,92vw);max-height:min(60vh,520px);display:flex;flex-direction:column;'
        + 'background:var(--dshc-bg,#1b1f27);color:var(--dshc-fg,#e8eaee);border-radius:12px;overflow:hidden;'
        + 'box-shadow:0 24px 64px rgba(0,0,0,.45);border:1px solid rgba(255,255,255,.08);}'
        + '.dshc-input{width:100%;box-sizing:border-box;border:0;outline:0;background:transparent;color:inherit;'
        + 'font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;padding:14px 16px;}'
        + '.dshc-input::placeholder{color:rgba(232,234,238,.42);}'
        + '.dshc-list{overflow-y:auto;border-top:1px solid rgba(255,255,255,.08);padding:6px;}'
        + '.dshc-row{display:flex;gap:10px;align-items:center;padding:9px 10px;border-radius:8px;cursor:pointer;}'
        + '.dshc-row[data-active="1"]{background:rgba(120,170,255,.18);}'
        + '.dshc-tag{flex:none;font-size:10px;letter-spacing:.04em;padding:2px 6px;border-radius:999px;'
        + 'background:rgba(255,255,255,.08);color:rgba(232,234,238,.72);}'
        + '.dshc-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px;}'
        + '.dshc-detail{flex:none;max-width:44%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
        + 'font-size:11.5px;color:rgba(232,234,238,.5);}'
        + '.dshc-empty{padding:18px;text-align:center;font-size:12.5px;color:rgba(232,234,238,.55);}'
        + '.dshc-foot{display:flex;gap:14px;padding:8px 14px;border-top:1px solid rgba(255,255,255,.08);'
        + 'font-size:11px;color:rgba(232,234,238,.45);}'
        + '.dshc-mark{position:fixed;z-index:2147482900;pointer-events:none;border:2px solid #ffd666;'
        + 'border-radius:8px;box-shadow:0 0 0 3px rgba(255,214,102,.28),0 6px 24px rgba(0,0,0,.28);'
        + 'transition:opacity .3s;} '
        + '.dshc-mark-tag{position:absolute;top:-11px;left:-2px;background:#ffd666;color:#2a2107;'
        + 'font:11px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;padding:0 6px;border-radius:5px;'
        + 'white-space:nowrap;} '
        + '.dshc-toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483200;'
        + 'background:#11151c;color:#e8eaee;border:1px solid rgba(255,255,255,.12);border-radius:8px;'
        + 'padding:8px 14px;font:12.5px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;'
        + 'box-shadow:0 12px 32px rgba(0,0,0,.4);}';

      var KIND_LABEL = { session: '会话', action: '动作', command: '命令', message: '原文' };

      function useToast() {
        var [toast, setToast] = useState(null);
        var timer = useRef(0);
        var push = useCallback(function (text) {
          setToast(String(text || ''));
          clearTimeout(timer.current);
          timer.current = setTimeout(function () { setToast(null); }, 1800);
        }, []);
        useEffect(function () {
          return function () { clearTimeout(timer.current); };
        }, []);
        return [toast, push];
      }

      function Palette() {
        if (!boot.rendered) {
          boot.rendered = true;
          beacon('rendered', { hotkey: 'Mod+Shift+P' });
        }
        var [open, setOpen] = useState(false);
        var [query, setQuery] = useState('');
        var [active, setActive] = useState(0);
        var [toast, pushToast] = useToast();
        var inputRef = useRef(null);
        var openRef = useRef(false);
        openRef.current = open; // 热键回调里要读最新值，所以每次渲染同步一次
        var listRef = useRef(null);

        var actions = useMemo(builtinActions, []);
        var [messages, setMessages] = useState([]);
        var [searchMeta, setSearchMeta] = useState(null);
        // 输入法组字期间 value 里是拼音编码，此时搜必然 0 命中且白打宿主
        var [composing, setComposing] = useState(false);
        var hintText = (function () {
          var q = String(query || '').trim();
          if (searchMeta && searchMeta.missing) return "没认出当前是哪个会话，切一下会话再试";
          if (searchMeta && searchMeta.mismatch) return '疑似搜错会话（宿主说实际是「' + String(searchMeta.actualTitle).slice(0, 16) + '」）';
          if (searchMeta && searchMeta.fallback) return '没认出当前会话，按最新会话搜的';
          if (q.length === 1 && /[a-z0-9]/.test(q)) return "单个字母会命中一切，多打几个字";
          // 索引是从头往后读的，最近的消息在文件末尾、最后才进索引。
          // 顺序很关键：先看有没有结果，再看读没读完——会话一直在写，done 永远是 false。
          if (searchMeta && !messages.length && !searchMeta.done) {
            return '正在读原文 ' + (searchMeta.indexed || 0) + ' 条…';
          }
          if (searchMeta && searchMeta.total === 0) return '本会话里没有「' + q + '」';
          if (searchMeta && searchMeta.older > 0 && !messages.length) {
            return '最近 ' + RECENT_TURNS + ' 轮内没有，更早还有 ' + searchMeta.older + ' 条（不跳）' + slowHint();
          }
          return '最近 ' + RECENT_TURNS + ' 轮里没有匹配' + slowHint();
        })();

        // 当前会话内查找：索引只在真正输入时建一次，之后每次按键都走缓存 + 80ms 防抖
        useEffect(function () {
          var parsed = parseQuery(query);
          if (composing) return;   // 组字中：拼音编码不是搜索词
          if (!parsed.q || parsed.mode === "actions") {
            setMessages([]);
            setSearchMeta(null);
            return;
          }
          var alive = true;
          var timer = 0;
          var attempts = 0;
          function run() {
            var t0 = Date.now();
            loadCurrentSession().then(function (cur) {
              if (!alive) return;
              return searchWithImeFix(cur && cur.id, parsed.q).then(function (res) {
                if (!alive) return;
                setMessages(res.hits);
                // 每次搜索都留真实数字：以后出问题不用再猜是哪一环
                if (res.imeFix) pushToast("已忽略输入法残留，按「" + res.imeFix.slice(0, 14) + "」搜索");
                syncRecentTurns(res.recentTurns);
                beacon("search-ok", {
                  turns: RECENT_TURNS,
                  q: String(parsed.q).slice(0, 24),
                  hits: res.hits.length,
                  total: res.total,
                  older: res.older || 0,
                  indexed: res.indexed,
                  done: !!res.done,
                  missing: !!res.sessionMissing,
                  mismatch: !!res.sessionMismatch,
                  fallback: !!res.fallback,
                  imeFix: res.imeFix || "",
                  attempts: attempts + 1,
                  ms: Date.now() - t0,
                  sid: String((cur && cur.id) || "").slice(-8),
                });
                setSearchMeta({
                  older: res.older || 0,
                  total: res.total,
                  indexed: res.indexed,
                  done: res.done,
                  missing: res.sessionMissing,
                  mismatch: res.sessionMismatch,
                  actualTitle: res.actualTitle,
                  fallback: !!res.fallback,
                  ms: Date.now() - t0,
                });
                // 会话判定失败时不要继续轮询：否则每 260ms 打一次宿主，还是空结果
                if (res.sessionMissing || res.sessionMismatch) return;
                // 只在「没结果且没读完」时继续轮询：会话一直在写，done 不会变 true；
                // 已经有命中就直接用，否则每 260ms 打一次宿主、每次最多 1.5 秒。
                attempts += 1;
                if (!res.done && !res.hits.length && attempts < 6) timer = setTimeout(run, 260);
              });
            });
          }
          timer = setTimeout(run, 100);
          return function () {
            alive = false;
            clearTimeout(timer);
          };
        }, [query, composing]);

        var items = useMemo(function () {
          var parsed = parseQuery(query);
          var base = [];
          if (parsed.mode !== "messages") {
            base = rankItems(actions.concat(COMMANDS), parsed.q, 40);
            if (!parsed.q) base = sortByUsage(base);
          }
          if (parsed.mode === "actions") return base;
          if (!parsed.q) return base;
          // 搜正文时，命中消息排最前
          return messages.concat(base);
        }, [actions, messages, query]);

        // 默认选中项：只要第一条命中属于「同内容多处」的分组，就把光标放到最早那处。
        // 实测：我复述过的测试句会排在原文前面，回车就落到复述上——用户看到的是
        // 「跳到你自己写的那条」，而不是他要找的原文。标签能提示，但默认项更省事。
        useEffect(function () {
          var first = items[0];
          var pick = 0;
          if (first && first.kind === "message" && first.hit && first.hit.dupCount > 1 && !first.hit.dupOldest) {
            var oldest = first.hit.dupOldestOrdinal;
            for (var i = 0; i < items.length; i += 1) {
              var it = items[i];
              if (it && it.kind === "message" && it.hit && it.hit.ordinal === oldest) { pick = i; break; }
            }
          }
          setActive(pick);
        }, [query, open, items]);

        var refresh = useCallback(function () {
          loadCurrentSession();
        }, []);

        var close = useCallback(function () {
          setOpen(false);
          setQuery('');
        }, []);

        var openPalette = useCallback(function () {
          setOpen(true);
          refresh();
        }, [refresh]);

        // 全局热键。
        // 注意：Mod+K 是平台自己的会话搜索，抢不过也不该抢，所以默认用 Mod+Shift+P。
        useEffect(function () {
          var keysSeen = 0;
          function onKey(e) {
            var mod = e.ctrlKey || e.metaKey;
            if (mod && e.shiftKey && (e.code === 'KeyP' || e.key === 'P' || e.key === 'p')) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(function (was) {
                if (was) { setQuery(''); return false; }
                refresh();
                return true;
              });
              return;
            }
            // 键位探针默认关闭（免得给用户写垃圾日志）：
            // 控制台里执行 localStorage.setItem('dshcDebug', '1') 后再刷新才记录。
            if (mod && keysSeen < 12 && debugKeys()) {
              keysSeen += 1;
              beacon('key-seen', { key: String(e.key).slice(0, 12), code: String(e.code || '').slice(0, 16) });
            }
            if (e.key === "Escape" && openRef.current) {
              // preventDefault 必须在事件本身同步执行，不能放进 setState 的 updater
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              setQuery("");
            }
          }
          window.addEventListener('keydown', onKey, true);
          return function () { window.removeEventListener('keydown', onKey, true); };
        }, [refresh]);

        useEffect(function () {
          if (!open) return;
          var focusTimer = setTimeout(function () {
            if (inputRef.current) inputRef.current.focus();
          }, 0);
          return function () {
            clearTimeout(focusTimer);
          };
        }, [open]);

        var runItem = useCallback(function (item, opts) {
          // 消息命中的 id 是临时的（hit-3-1707），记进使用频率毫无意义还会把存储灌满
          if (item && item.id && item.kind !== "message") bumpUsage(item.id);
          if (!item) return;
          opts = opts || {};
          if (item.kind === 'message') {
            close();
            // 跳转是异步的，异常原来会变成未处理的 rejection：既没日志也没提示
            try {
              Promise.resolve(jumpToHit(item.hit, pushToast)).catch(function (err) {
                beacon('jump-error', { err: String((err && err.message) || err) });
                pushToast('跳转出错：' + String((err && err.message) || err).slice(0, 60));
              });
            } catch (err) {
              beacon('jump-error', { err: String((err && err.message) || err) });
              pushToast('跳转出错：' + String((err && err.message) || err).slice(0, 60));
            }
            return;
          }
          if (item.kind === 'command') {
            var r = injectText(item.label);
            pushToast(r.note);
            close();
            return;
          }
          if (typeof item.run === 'function') {
            // 动作抛错原来会静默消失（连日志都没有），包一层把错因记下来
            try {
              var out = item.run();
              if (out && out.note) pushToast(out.note);
            } catch (err) {
              beacon("action-error", { id: item.id, err: String((err && err.message) || err) });
              pushToast("动作出错：" + String((err && err.message) || err).slice(0, 60));
            }
            close();
            return;
          }
          if (item.run === 'diag') {
            beacon('manual-diag', { query: query, items: items.length, open: open });
            pushToast('已写诊断');
            close();
            return;
          }
        }, [close, items.length, open, pushToast, query, refresh]);

        function onInputKeyDown(e) {
          // 中文输入法：回车用于确认候选词，此时不能执行条目
          // （e.nativeEvent.isComposing 覆盖现代浏览器，keyCode 229 覆盖旧实现）
          var composing = (e.nativeEvent && e.nativeEvent.isComposing) || e.keyCode === 229;

          if (composing) return;

          if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            if (!items.length) return;
            var step = e.key === "ArrowDown" ? 1 : -1;
            var nextIndex = active + step;
            if (nextIndex < 0) nextIndex = items.length - 1;
            if (nextIndex >= items.length) nextIndex = 0;
            setActive(nextIndex);
            var jumpTarget = items[nextIndex];
            if (jumpTarget && jumpTarget.kind === "message") jumpToHit(jumpTarget.hit, pushToast, true);
            return;
          }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive(function (i) { return items.length ? (i + 1) % items.length : 0; });
            return;
          }
          if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive(function (i) { return items.length ? (i - 1 + items.length) % items.length : 0; });
            return;
          }
          if (e.key === "Enter") {
            e.preventDefault();
            if (e.ctrlKey || e.metaKey) {
              close();
              exportCurrentSession(pushToast, parseQuery(query).q);
              return;
            }
            var target = items[active];
            if (!target) return;
            // 搜原文没命中时，列表里只剩动作项——这时候回车不该顺手把动作跑掉
            if (target.kind === "action" && !actionMatchedByQuery(target)) {
              pushToast("本会话没有命中「" + parseQuery(query).q + "」，回车未执行动作");
              return;
            }
            runItem(target);
            return;
          }
          if (e.key === "Tab") {
            e.preventDefault();
            setActive(function (i) { return items.length ? (i + 1) % items.length : 0; });
          }
        }

        // 空查询时所有动作都算「命中」；有查询时必须真的匹配到动作文本，才允许回车执行
        function actionMatchedByQuery(target) {
          var parsed = parseQuery(query);
          if (!parsed.q) return true;
          if (parsed.mode === "messages") return false;
          var pool = rankItems(actions.concat(COMMANDS), parsed.q, 40);
          for (var i = 0; i < pool.length; i += 1) {
            if (pool[i].id === target.id) return true;
          }
          return false;
        }

        useEffect(function () {
          if (!open || !listRef.current) return;
          var list = listRef.current;
          var row = list.querySelector('[data-active="1"]');
          if (!row) return;
          // 不能用 scrollIntoView：它会把可滚祖先（包括对话区）一起滚走，
          // 于是选条目时页面自己往上跳。这里只动列表自己的 scrollTop。
          var listBox = list.getBoundingClientRect();
          var rowBox = row.getBoundingClientRect();
          if (rowBox.top < listBox.top) {
            list.scrollTop -= (listBox.top - rowBox.top) + 6;
          } else if (rowBox.bottom > listBox.bottom) {
            list.scrollTop += (rowBox.bottom - listBox.bottom) + 6;
          }
        }, [active, open]);

        if (!open) {
          return h(React.Fragment, null,
            h('style', { id: STYLE_ID, dangerouslySetInnerHTML: { __html: CSS } }),
            toast ? h('div', { className: 'dshc-toast' }, toast) : null);
        }

        return h(React.Fragment, null,
          h('style', { id: STYLE_ID, dangerouslySetInnerHTML: { __html: CSS } }),
          h('div', {
            className: 'dshc-overlay',
            role: 'dialog',
            'aria-modal': 'true',
            onMouseDown: function (e) { if (e.target === e.currentTarget) close(); },
          },
          h('div', { className: 'dshc-panel' },
            h('input', {
              ref: inputRef,
              className: 'dshc-input',
              value: query,
              placeholder: '搜最近 30 轮原文 / 跑命令⋯  「>」只搜命令  「#」只搜原文  Alt+↑↓ 翻命中',
              spellCheck: false,
              autoComplete: 'off',
              onChange: function (e) { setQuery(e.target.value); },
              onCompositionStart: function () { setComposing(true); },
              onCompositionEnd: function (e) {
                setComposing(false);
                setQuery(e.target.value);   // 组字结束用最终中文重搜
              },
              onKeyDown: onInputKeyDown,
            }),
            h('div', { className: 'dshc-list', ref: listRef },
              items.length === 0
                ? h('div', { className: 'dshc-empty' }, String(query || '').trim().length < 1 ? '输入关键词，搜当前会话的原文' : hintText)
                : items.map(function (item, index) {
                  return h('div', {
                    key: item.id + ':' + index,
                    className: 'dshc-row',
                    'data-active': index === active ? '1' : '0',
                    onMouseEnter: function () { setActive(index); },
                    onMouseDown: function (e) { e.preventDefault(); runItem(item); },
                  },
                  h('span', { className: 'dshc-tag' }, KIND_LABEL[item.kind] || '条目'),
                  h('span', { className: 'dshc-label' }, item.label || item.id),
                  item.detail ? h('span', { className: 'dshc-detail' }, item.detail) : null);
                })),
            h('div', { className: 'dshc-foot' },
              h('span', null, 'Ctrl+Shift+P 开合'),
              h('span', null, '↑↓ 选择'),
              h('span', null, 'Enter 执行'),
              h('span', null, 'Ctrl+Enter 导出本会话'),
              searchMeta && searchMeta.total
                ? h('span', null, ((!searchMeta.done && !searchMeta.total) ? '读原文中 ' + (searchMeta.indexed || 0) + ' 条…' : '最近 ' + RECENT_TURNS + ' 轮内命中 ' + (searchMeta.total - (searchMeta.older || 0)) + (searchMeta.older ? '，更早 ' + searchMeta.older + ' 条不计入' : '')))
                : null,
              h('span', null, '仅当前会话')))),
          toast ? h('div', { className: 'dshc-toast' }, toast) : null);
      }

      // 错误边界：面板渲染一炸，界面上什么都没有、控制台也未必有人看，
      // 所以这里兜住异常并写一条 diag，至少能查到「炸了」这件事。
      var Boundary = (function () {
        function Boundary(props) {
          React.Component.call(this, props);
          this.state = { dead: false };
        }
        Boundary.prototype = Object.create(React.Component.prototype);
        Boundary.prototype.constructor = Boundary;
        Boundary.prototype.componentDidCatch = function (err) {
          beacon('render-error', { err: String((err && err.message) || err).slice(0, 300) });
          this.setState({ dead: true });
        };
        Boundary.prototype.render = function () {
          return this.state.dead ? null : this.props.children;
        };
        return Boundary;
      })();

      function Guarded() {
        return h(Boundary, null, h(Palette));
      }

      var registeredCtx = null;

      /**
       * 槽位是别的插件声明的，插件加载顺序不保证它已经在了：
       * 直接 register 会报 `slot "shell.overlay" is not declared`。
       * 必须先 inject 等声明，回调里再 register——这也是桌宠验证过的路径。
       */
      function mount(ctx) {
        var done = false;
        function register() {
          if (done || registeredCtx === ctx) return;
          try {
            ctx.slots.register({ name: 'shell.overlay', id: 'dsh-command', order: 40 }, Guarded);
            registeredCtx = ctx;
            done = true;
            boot.mounted = true;
            beacon('mounted', { slot: 'shell.overlay' });
          } catch (err) {
            record('register: ' + ((err && err.message) || err));
            beacon('register-error', { err: String((err && err.message) || err).slice(0, 200) });
          }
        }
        try {
          ctx.slots.inject('shell.overlay', register);
          beacon('inject', { slot: 'shell.overlay' });
        } catch (err) {
          record('inject: ' + ((err && err.message) || err));
          beacon('inject-error', { err: String((err && err.message) || err).slice(0, 200) });
          register();
        }
      }

      return {
        inject: ['slots'],
        apply: function (ctx) {
          try {
            mount(ctx);
          } catch (err) {
            record('apply: ' + ((err && err.message) || err));
            throw err;
          }
        },
      };
    },
  });

  boot.loaded = true;
})();
