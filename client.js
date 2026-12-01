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
    const idx = lower.indexOf(q);
    if (idx < 0) return null;
    return { start: idx, end: idx + q.length };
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
      { id: 'act-copy-path', kind: 'action', label: '复制工作区路径', detail: '当前会话的工作目录', aliases: ['fzgzqlj', 'cwd'], run: copyWorkspacePath },
      { id: 'act-refresh', kind: 'action', label: '刷新会话列表', detail: '重新扫描 ~/.dsh/sessions', aliases: ['sxhh', 'refresh'], run: 'refresh' },
      { id: 'act-diag', kind: 'action', label: '写一条诊断', detail: '把当前状态写进 dsh-command-diag.log', aliases: ['xzd', 'diag'], run: 'diag' },
    ];
  }

  var COMMANDS = [
    { id: 'cmd-plan', kind: 'command', label: '/plan', detail: '计划模式', aliases: ['plan', 'jhms'] },
    { id: 'cmd-goal', kind: 'command', label: '/goal', detail: '目标模式', aliases: ['goal', 'mbms'] },
    { id: 'cmd-export', kind: 'command', label: '/export', detail: '导出会话', aliases: ['export', 'dc'] },
    { id: 'cmd-file', kind: 'command', label: '/file', detail: '附加文件', aliases: ['file', 'fjwj'] },
  ];

  function composerEl() {
    var el = document.querySelector('textarea');
    if (el) return el;
    var editable = document.querySelector('[contenteditable="true"]');
    return editable || null;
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

  function copyWorkspacePath() {
    var sessions = window.__dshCommandSessions || [];
    var first = sessions[0];
    var guess = first && first.project ? first.project : '';
    if (guess) return copyText(guess);
    return { ok: false, note: '没有可复制的工作区路径' };
  }

  function debugKeys() {
    try { return window.localStorage && window.localStorage.getItem('dshcDebug') === '1'; } catch (err) { return false; }
  }

  function relativeTime(ms) {
    var diff = Date.now() - Number(ms || 0);
    if (!isFinite(diff) || diff < 0) return '';
    var min = Math.floor(diff / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return min + ' 分钟前';
    var hour = Math.floor(min / 60);
    if (hour < 24) return hour + ' 小时前';
    var day = Math.floor(hour / 24);
    if (day < 30) return day + ' 天前';
    return new Date(Number(ms)).toISOString().slice(0, 10);
  }

  function fetchSessions() {
    return fetch(SESSIONS_API, { headers: { accept: 'application/json' } })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        var list = (data && data.sessions) || [];
        window.__dshCommandSessions = list;
        return list.map(function (s) {
          return {
            id: 'ses-' + s.id,
            kind: 'session',
            label: s.title || s.id,
            detail: (s.project || '') + ' · ' + relativeTime(s.updatedAt),
            aliases: [s.id.slice(0, 8)],
            keywords: [s.project],
            session: s,
          };
        });
      })
      .catch(function (err) {
        record('sessions: ' + ((err && err.message) || err));
        return [];
      });
  }

  // ===== 历史消息：搜索 + 跳转 =====
  var SEARCH_API = 'api/dsh-command.search';
  var lastSearch = { q: '', at: 0 };

  function searchMessages(query) {
    var q = String(query || '').trim();
    if (q.length < 2) return Promise.resolve([]);
    return fetch(SEARCH_API + '?q=' + encodeURIComponent(q) + '&limit=40', { headers: { accept: 'application/json' } })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        var hits = (data && data.hits) || [];
        window.__dshCommandSearchMeta = { total: data.total || 0, pending: data.pending || 0, ms: data.ms || 0 };
        return hits.map(function (hit, i) {
          return {
            id: 'msg-' + i + '-' + hit.sessionId.slice(0, 6),
            kind: 'message',
            label: hit.snippet,
            detail: (hit.role === 'user' ? '你' : '助手') + ' · ' + (hit.title || '').slice(0, 26) + ' · ' + relativeTime(hit.time),
            hit: hit,
          };
        });
      })
      .catch(function (err) {
        record('search: ' + ((err && err.message) || err));
        return [];
      });
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function setInputValue(el, value) {
    var proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function findSessionSearchInput() {
    var inputs = document.querySelectorAll('input');
    for (var i = 0; i < inputs.length; i += 1) {
      var ph = String(inputs[i].placeholder || inputs[i].getAttribute('aria-label') || '');
      if (/搜索会话|会话名称|search session|search chat/i.test(ph)) return inputs[i];
    }
    return null;
  }

  /** 在侧栏结果里按标题点开那条会话。 */
  function clickSessionByTitle(title) {
    var needle = String(title || '').slice(0, 14).trim();
    if (!needle) return false;
    var all = document.querySelectorAll('a,button,[role="button"],[role="option"],li');
    var best = null;
    for (var i = 0; i < all.length; i += 1) {
      var el = all[i];
      if (el.closest('.dshc-overlay')) continue;
      var text = String(el.textContent || '');
      if (text.indexOf(needle) < 0) continue;
      if (!best || text.length < String(best.textContent || '').length) best = el;
    }
    if (!best) return false;
    best.click();
    return true;
  }

  /** 在已渲染的对话里找到那句话，滚到中间并闪一下。 */
  function highlightNeedle(needle) {
    var target = String(needle || '').replace(/^…|…$/g, '').trim();
    if (target.length < 4) return false;
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var node;
    while ((node = walker.nextNode())) {
      var text = node.nodeValue || '';
      if (text.length < 4) continue;
      if (text.indexOf(target) < 0) continue;
      var el = node.parentElement;
      if (!el || el.closest('.dshc-overlay')) continue;
      try { el.scrollIntoView({ block: 'center' }); } catch (err) { /* ignore */ }
      var prev = el.style.backgroundColor;
      el.style.transition = 'background-color .3s';
      el.style.backgroundColor = 'rgba(255,214,102,.38)';
      setTimeout(function () { el.style.backgroundColor = prev; }, 2400);
      return true;
    }
    return false;
  }

  /** 跳转主流程：开搜索框 → 输入会话标题 → 点开结果 → 定位到那句话。 */
  function jumpToMessage(hit) {
    return sleep(60)
      .then(function () {
        var input = findSessionSearchInput();
        if (!input) {
          // 平台的搜索框没开：用合成热键把它叫出来（Ctrl+K 是平台的绑定）
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }));
          return sleep(180).then(findSessionSearchInput);
        }
        return input;
      })
      .then(function (input) {
        if (!input) return { ok: false, note: '没找到平台的会话搜索框，已复制那句话' };
        setInputValue(input, String(hit.title || '').slice(0, 30));
        return sleep(260).then(function () {
          var clicked = clickSessionByTitle(hit.title);
          if (!clicked) return { ok: false, note: '搜索里没点开这条会话，已复制那句话' };
          return sleep(520).then(function () {
            var lit = highlightNeedle(hit.snippet);
            return { ok: true, note: lit ? '已跳转并定位到那句话' : '已跳转到该会话（那条消息可能还没渲染出来）' };
          });
        });
      })
      .catch(function (err) {
        record('jump: ' + ((err && err.message) || err));
        return { ok: false, note: '跳转失败，已复制那句话' };
      });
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
        var [sessions, setSessions] = useState([]);
        var [loading, setLoading] = useState(false);
        var [toast, pushToast] = useToast();
        var inputRef = useRef(null);
        var listRef = useRef(null);

        var actions = useMemo(builtinActions, []);
        var [messages, setMessages] = useState([]);
        var [searchMeta, setSearchMeta] = useState(null);

        // 消息全文搜索：防抖 180ms，只有 ≥2 个字才发请求
        useEffect(function () {
          var q = String(query || '').trim();
          if (q.length < 2) {
            setMessages([]);
            setSearchMeta(null);
            return;
          }
          var alive = true;
          var timer = setTimeout(function () {
            searchMessages(q).then(function (rows) {
              if (!alive) return;
              setMessages(rows);
              setSearchMeta(window.__dshCommandSearchMeta || null);
            });
          }, 180);
          return function () {
            alive = false;
            clearTimeout(timer);
          };
        }, [query]);

        var items = useMemo(function () {
          var base = rankItems(actions.concat(COMMANDS, sessions), query, 40);
          if (String(query || '').trim().length < 2) return base;
          // 搜正文时，命中消息排最前（服务端已按时间倒序）
          return messages.concat(base);
        }, [actions, sessions, messages, query]);

        useEffect(function () { setActive(0); }, [query, open]);

        var refresh = useCallback(function () {
          setLoading(true);
          fetchSessions().then(function (rows) {
            setSessions(rows);
            setLoading(false);
          });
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
            if (e.key === 'Escape') {
              setOpen(function (was) {
                if (was) { e.preventDefault(); e.stopPropagation(); setQuery(''); }
                return false;
              });
            }
          }
          window.addEventListener('keydown', onKey, true);
          return function () { window.removeEventListener('keydown', onKey, true); };
        }, [refresh]);

        useEffect(function () {
          if (!open) return;
          var t = setTimeout(function () {
            if (inputRef.current) inputRef.current.focus();
          }, 0);
          return function () { clearTimeout(t); };
        }, [open]);

        var runItem = useCallback(function (item, opts) {
          if (!item) return;
          opts = opts || {};
          if (item.kind === 'session') {
            var s = item.session || {};
            if (opts.exportIt) {
              var url = EXPORT_API + '?id=' + encodeURIComponent(s.id || '');
              var a = document.createElement('a');
              a.href = url;
              a.download = (s.id || 'session') + '.md';
              document.body.appendChild(a);
              a.click();
              a.remove();
              pushToast('正在导出 Markdown');
            } else {
              var res = copyText(s.id || '');
              pushToast(res.note);
            }
            close();
            return;
          }
          if (item.kind === 'message') {
            var hit = item.hit || {};
            close();
            jumpToMessage(hit).then(function (res) {
              if (!res.ok) copyText(hit.snippet || '');
              pushToast(res.note);
            });
            return;
          }
          if (item.kind === 'command') {
            var r = injectText(item.label);
            pushToast(r.note);
            close();
            return;
          }
          if (typeof item.run === 'function') {
            var out = item.run();
            if (out && out.note) pushToast(out.note);
            close();
            return;
          }
          if (item.run === 'refresh') { refresh(); pushToast('已刷新会话列表'); return; }
          if (item.run === 'diag') {
            beacon('manual-diag', { query: query, items: items.length, open: open });
            pushToast('已写诊断');
            close();
            return;
          }
        }, [close, items.length, open, pushToast, query, refresh]);

        function onInputKeyDown(e) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive(function (i) { return items.length ? (i + 1) % items.length : 0; });
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive(function (i) { return items.length ? (i - 1 + items.length) % items.length : 0; });
            return;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            runItem(items[active], { exportIt: e.ctrlKey || e.metaKey });
            return;
          }
          if (e.key === 'Tab') {
            e.preventDefault();
            setActive(function (i) { return items.length ? (i + 1) % items.length : 0; });
          }
        }

        useEffect(function () {
          if (!open || !listRef.current) return;
          var row = listRef.current.querySelector('[data-active="1"]');
          if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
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
              placeholder: '搜会话 / 搜历史原文 / 跑命令⋯  ↑↓ 选择，Enter 执行，Ctrl+Enter 导出会话',
              spellCheck: false,
              autoComplete: 'off',
              onChange: function (e) { setQuery(e.target.value); },
              onKeyDown: onInputKeyDown,
            }),
            h('div', { className: 'dshc-list', ref: listRef },
              items.length === 0
                ? h('div', { className: 'dshc-empty' }, loading ? '正在读会话⋯' : '没有匹配的条目')
                : items.map(function (item, index) {
                  return h('div', {
                    key: item.id + ':' + index,
                    className: 'dshc-row',
                    'data-active': index === active ? '1' : '0',
                    onMouseEnter: function () { setActive(index); },
                    onMouseDown: function (e) { e.preventDefault(); runItem(item, { exportIt: e.ctrlKey || e.metaKey }); },
                  },
                  h('span', { className: 'dshc-tag' }, KIND_LABEL[item.kind] || '条目'),
                  h('span', { className: 'dshc-label' }, item.label || item.id),
                  item.detail ? h('span', { className: 'dshc-detail' }, item.detail) : null);
                })),
            h('div', { className: 'dshc-foot' },
              h('span', null, 'Ctrl+Shift+P 开合'),
              h('span', null, '↑↓ 选择'),
              h('span', null, 'Enter 执行'),
              h('span', null, 'Ctrl+Enter 导出会话'),
              searchMeta && searchMeta.total
                ? h('span', null, '正文命中 ' + searchMeta.total + (searchMeta.pending ? '（索引中）' : ''))
                : null,
              h('span', null, sessions.length + ' 个会话')))),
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
