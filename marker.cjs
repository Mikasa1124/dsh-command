// 「找到了但看不见」的修法：
//   1) 滚动后测量元素矩形，不在视口就手动调 scrollTop 再测
//   2) 不再改目标元素的背景（会被 React 重渲染抹掉），改成在 body 上画一个
//      绝对定位的黄色框 + 「第 N 条」标签，2.6 秒后自己消失
//   3) 把 rect / scrollTop / 命中的文字片段写进 diag，能验证
const fs = require('node:fs');

let s = fs.readFileSync('client.template.js', 'utf8');
const fail = (m) => {
  console.error('✗ ' + m);
  process.exit(1);
};
const L = (...l) => l.join('\n');

// ── 1) CSS：标记框与标签
if (!s.includes('dshc-mark')) {
  const cssAnchor = "        + '.dshc-toast{";
  const idx = s.indexOf(cssAnchor);
  if (idx < 0) fail('找不到 CSS 插入点');
  const css = L(
    "        + '.dshc-mark{position:fixed;z-index:2147482000;pointer-events:none;border:2px solid #ffd666;'",
    "        + 'border-radius:8px;box-shadow:0 0 0 3px rgba(255,214,102,.28),0 6px 24px rgba(0,0,0,.28);'",
    "        + 'transition:opacity .3s;} '",
    "        + '.dshc-mark-tag{position:absolute;top:-11px;left:-2px;background:#ffd666;color:#2a2107;'",
    "        + 'font:11px/1.6 -apple-system,\"Segoe UI\",\"Microsoft YaHei\",sans-serif;padding:0 6px;border-radius:5px;'",
    "        + 'white-space:nowrap;} '",
    '',
  );
  s = s.slice(0, idx) + css + s.slice(idx);
}

// ── 2) revealEl 重写
const rStart = s.indexOf('  // 滚到某个元素并高亮');
const rEnd = s.indexOf('  function sleep(ms) {');
if (rStart < 0 || rEnd < 0) fail('找不到 revealEl 范围');

const newReveal = L(
  '  // 滚到某个元素，并在它上面画一个独立浮层标记。',
  '  // 不依赖目标元素自身的样式（React 重渲染会把内联样式抹掉），也不依赖容器层级。',
  '  function visibleIn(rect, scrollerRect) {',
  '    if (!rect) return false;',
  '    var top = scrollerRect ? scrollerRect.top : 0;',
  '    var bottom = scrollerRect ? scrollerRect.bottom : (window.innerHeight || 900);',
  '    return rect.bottom > top + 4 && rect.top < bottom - 4;',
  '  }',
  '',
  '  function markElement(el, label) {',
  '    if (!el || !el.getBoundingClientRect) return null;',
  '    var rect = el.getBoundingClientRect();',
  '    if (!rect || (rect.width === 0 && rect.height === 0)) return null;',
  '    var box = document.createElement("div");',
  '    box.className = "dshc-mark";',
  '    box.style.left = Math.round(rect.left - 4) + "px";',
  '    box.style.top = Math.round(rect.top - 4) + "px";',
  '    box.style.width = Math.round(rect.width + 8) + "px";',
  '    box.style.height = Math.round(rect.height + 8) + "px";',
  '    if (label) {',
  '      var tag = document.createElement("div");',
  '      tag.className = "dshc-mark-tag";',
  '      tag.textContent = label;',
  '      box.appendChild(tag);',
  '    }',
  '    document.body.appendChild(box);',
  '    setTimeout(function () {',
  '      box.style.opacity = "0";',
  '      setTimeout(function () {',
  '        try { box.remove(); } catch (err) { /* ignore */ }',
  '      }, 320);',
  '    }, 2600);',
  '    return rect;',
  '  }',
  '',
  '  async function revealEl(el, toastFn, quiet) {',
  '    if (!el || !el.isConnected) {',
  '      if (toastFn) toastFn("那句话已经不在页面上了，再搜一次");',
  '      return false;',
  '    }',
  '    var scroller = conversationScroller();',
  '    var sRect = scroller && scroller.getBoundingClientRect ? scroller.getBoundingClientRect() : null;',
  '',
  '    try { el.scrollIntoView({ block: "center" }); } catch (err) { /* ignore */ }',
  '    await sleep(80);',
  '',
  '    var rect = el.getBoundingClientRect();',
  '    if (scroller && !visibleIn(rect, sRect)) {',
  '      // 平台自己的滚动可能被「粘底」逻辑抢回去，这里直接按差值推一次',
  '      var delta = rect.top - (sRect.top + sRect.height / 2);',
  '      scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);',
  '      await sleep(120);',
  '      rect = el.getBoundingClientRect();',
  '    }',
  '',
  '    clearHighlight();',
  '    var label = el.getAttribute && el.getAttribute("data-dshc-label") ? el.getAttribute("data-dshc-label") : "";',
  '    var painted = markElement(el, label);',
  '    beacon("reveal", {',
  '      top: Math.round(rect.top),',
  '      height: Math.round(rect.height),',
  '      mark: !!painted,',
  '      scrollTop: scroller ? Math.round(scroller.scrollTop) : -1,',
  '      text: String(el.textContent || "").replace(/\\s+/g, " ").slice(0, 40),',
  '      cls: String(el.className || "").slice(0, 40),',
  '    });',
  '    if (!quiet && toastFn) toastFn(painted ? "已定位（黄框标出）" : "找到了，但没能量出位置");',
  '    return true;',
  '  }',
  '',
  '',
);
s = s.slice(0, rStart) + newReveal + s.slice(rEnd);

// ── 3) 定位到的元素带上「第 N 条」标签，标记框上就能看见
s = s.replace(
  '      var row = rowOf(node);\n      if (row) {',
  '      var row = rowOf(node);\n      if (row) {\n        try { row.setAttribute("data-dshc-label", "第 " + hit.ordinal + " 条"); } catch (err) { /* ignore */ }',
);

fs.writeFileSync('client.template.js', s);
console.log('浮层标记版:');
for (const k of ['dshc-mark', 'function markElement', 'function visibleIn', 'beacon("reveal"', 'data-dshc-label']) {
  console.log('  ' + k + ': ' + (s.includes(k) ? 'OK' : '缺'));
}
console.log('  clearHighlight 仍在: ' + (s.includes('function clearHighlight') ? '是' : '否'));
