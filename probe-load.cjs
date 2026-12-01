// 在离线的「假浏览器」里执行 client.js，并把 factory 真正调一次。
// 目的：把「加载期到底哪一步炸了」变成可复现的错误，而不是靠猜。
const fs = require('node:fs');
const vm = require('node:vm');

const files = process.argv.slice(2);
let bad = 0;

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const label = file + ' (' + src.length + 'B)';
  const captured = [];
  const stubs = [];
  const el = () => {
    const node = {
      style: {},
      classList: { add() {}, remove() {}, contains: () => false },
      dataset: {},
      children: [],
      childNodes: [],
      appendChild(c) { this.children.push(c); return c; },
      appendChildInline() {},
      insertBefore(c) { this.children.push(c); return c; },
      removeChild() {},
      remove() {},
      setAttribute() {},
      getAttribute: () => null,
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      contains: () => false,
      getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0 }),
      focus() {},
      blur() {},
      click() {},
      scrollIntoView() {},
      isConnected: true,
      textContent: '',
      innerHTML: '',
      tagName: 'DIV',
      className: '',
    };
    return node;
  };

  const documentStub = {
    head: el(),
    body: el(),
    documentElement: el(),
    createElement: () => el(),
    createElementNS: () => el(),
    createTextNode: (t) => ({ nodeValue: t }),
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    readyState: 'complete',
    visibilityState: 'visible',
    activeElement: el(),
    defaultView: null,
  };

  const win = {
    __ModuleLoader__: {
      load(entry) {
        captured.push(entry);
      },
      register(entry) {
        captured.push(entry);
      },
    },
    document: documentStub,
    localStorage: {
      store: {},
      getItem(k) { return this.store[k] === undefined ? null : this.store[k]; },
      setItem(k, v) { this.store[k] = String(v); },
      removeItem(k) { delete this.store[k]; },
    },
    location: { href: 'http://127.0.0.1/', origin: 'http://127.0.0.1', host: '127.0.0.1' },
    navigator: { userAgent: 'harness', clipboard: { writeText: () => Promise.resolve() } },
    setTimeout: (fn) => { try { fn(); } catch (e) { stubs.push('timer: ' + e.message); } return 0; },
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: () => ({ overflowY: 'auto' }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    Event: class { constructor(t) { this.type = t; } },
    CustomEvent: class { constructor(t) { this.type = t; } },
    NodeFilter: { SHOW_TEXT: 4 },
    fetch: () => Promise.resolve({ json: () => Promise.resolve({}), ok: true, text: () => Promise.resolve('') }),
    innerWidth: 1400,
    innerHeight: 900,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  win.window = win;
  win.globalThis = win;
  documentStub.defaultView = win;

  const sandbox = { ...win, console, Promise, Error, Math, JSON, Date, RegExp, Object, Array, String, Number, Boolean, Set, Map, WeakMap, Symbol };
  sandbox.window = win;
  sandbox.globalThis = sandbox;
  sandbox.document = documentStub;

  const ctx = vm.createContext(sandbox);
  let execErr = null;
  try {
    new vm.Script(src, { filename: file }).runInContext(ctx, { timeout: 5000 });
  } catch (e) {
    execErr = e;
  }

  console.log('\n== ' + label);
  if (execErr) {
    console.log('  ✗ 顶层执行抛错: ' + execErr.name + ': ' + execErr.message);
    console.log('    ' + String(execErr.stack || '').split('\n').slice(0, 4).join('\n    '));
    bad += 1;
    continue;
  }
  if (!captured.length) {
    console.log('  ✗ 没有调用 __ModuleLoader__.load —— 加载器会认为 import failed');
    bad += 1;
    continue;
  }
  const entry = captured[0];
  console.log('  ✓ 注册成功 id=' + entry.id + ' 类型=' + typeof entry.factory);
  if (typeof entry.factory !== 'function') {
    bad += 1;
    continue;
  }
  const fakeReact = {
    createElement: () => null,
    Fragment: 'Fragment',
    Component: class { constructor(p){ this.props = p || {}; this.state = {}; } setState(o){ this.state = Object.assign({}, this.state, o); } },
    useState: (v) => [v, () => {}],
    useEffect: () => {},
    useRef: () => ({ current: null }),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
  };
  try {
    const exportsObj = entry.factory((name) => {
      if (name === 'react') return fakeReact;
      if (name === 'react-dom') return { createPortal: () => null };
      throw new Error('unexpected require: ' + name);
    });
    console.log('  ✓ factory 执行成功，导出: ' + Object.keys(exportsObj || {}).join(', '));
    if (exportsObj && typeof exportsObj.apply === 'function') {
      try {
        exportsObj.apply({ slots: { inject: (n, cb) => cb({}), register: () => ({ dispose() {} }) }, get: () => undefined });
        console.log('  ✓ apply() 执行成功');
      } catch (e) {
        console.log('  ✗ apply() 抛错: ' + e.name + ': ' + e.message);
        bad += 1;
      }
    }
  } catch (e) {
    console.log('  ✗ factory 抛错: ' + e.name + ': ' + e.message);
    console.log('    ' + String(e.stack || '').split('\n').slice(0, 5).join('\n    '));
    bad += 1;
  }
  if (stubs.length) console.log('  ! 定时器里的错误: ' + stubs.slice(0, 3).join(' | '));
}

console.log('\n结论: ' + (bad === 0 ? '全部通过' : bad + ' 个版本在加载期就会失败'));
