// 依据日志里的真实结构重写定位：
//   [data-conversation-content] → (单一孩子) .scrollBody → 消息行...
// 而且列表是「加载更早」式分页：DOM 只保留最近一段，顺序 = 旧 → 新。
// 所以定位必须按「从末尾数第几条」来算，而不是拿总条数当块数。
const fs = require('node:fs');

let s = fs.readFileSync('client.template.js', 'utf8');
const fail = (m) => {
  console.error('✗ ' + m);
  process.exit(1);
};
const L = (...lines) => lines.join('\n');

// ── 1) 消息行容器：从 [data-conversation-content] 往下钻到「有多个孩子」的那层
const bStart = s.indexOf('  /** 按 DOM 顺序拿到消息块。DSH 的锚点是 [data-conversation-content]');
const bEnd = s.indexOf('  /** 把 needle 切成可比较的词块');
if (bStart < 0 || bEnd < 0) fail('找不到 messageBlocks 范围');

const newBlocks = L(
  '  /**',
  '   * 消息行容器。[data-conversation-content] 底下只有一层 .scrollBody，消息行在它下面，',
  '   * 所以往下钻到第一个「有多个孩子」的节点。',
  '   */',
  '  function messageContainer() {',
  '    var node = null;',
  '    try { node = document.querySelector("[data-conversation-content]"); } catch (err) { node = null; }',
  '    if (!node) return null;',
  '    for (var depth = 0; depth < 5 && node; depth += 1) {',
  '      if (!node.children || !node.children.length) return node;',
  '      if (node.children.length > 1) return node;',
  '      node = node.children[0];',
  '    }',
  '    return node;',
  '  }',
  '',
  '  /** 按 DOM 顺序（旧 → 新）拿到当前已渲染的消息行。 */',
  '  function messageBlocks() {',
  '    var box = messageContainer();',
  '    var blocks = [];',
  '    if (!box || !box.children) return blocks;',
  '    for (var i = 0; i < box.children.length; i += 1) {',
  '      var el = box.children[i];',
  '      if (skipNode(el)) continue;',
  '      if (String(el.textContent || "").trim().length < 2) continue;',
  '      blocks.push(el);',
  '    }',
  '    return blocks;',
  '  }',
  '',
  '  /** 列表是「加载更早」式分页：把滚动条顶到最上面，并点掉加载按钮。 */',
  '  function clickLoadEarlier() {',
  '    var nodes = [];',
  '    try { nodes = Array.prototype.slice.call(document.querySelectorAll("button,[role=button]")); } catch (err) { return false; }',
  '    for (var i = 0; i < nodes.length; i += 1) {',
  '      var text = String(nodes[i].textContent || "").trim();',
  '      if (!text || text.length > 12) continue;',
  '      if (text.indexOf("加载更早") < 0 && text.indexOf("Load earlier") < 0 && text.indexOf("更早") < 0) continue;',
  '      try { nodes[i].click(); return true; } catch (err) { /* ignore */ }',
  '    }',
  '    return false;',
  '  }',
  '',
  '  /** 一直往旧的方向翻，直到不再变长（或者已经够用）。 */',
  '  async function loadEarlierUntil(scroller, needBlocks, onStep) {',
  '    var stall = 0;',
  '    for (var round = 0; round < 80 && stall < 2; round += 1) {',
  '      var before = scroller.scrollHeight;',
  '      scroller.scrollTop = 0;',
  '      await sleep(260);',
  '      var clicked = clickLoadEarlier();',
  '      if (clicked) await sleep(360);',
  '      var after = scroller.scrollHeight;',
  '      var blocks = messageBlocks().length;',
  '      if (onStep) onStep({ round: round, blocks: blocks, scrollHeight: after });',
  '      if (blocks >= needBlocks) return blocks;',
  '      if (after === before && !clicked) stall += 1; else stall = 0;',
  '    }',
  '    return messageBlocks().length;',
  '  }',
  '',
  '',
);
s = s.slice(0, bStart) + newBlocks + s.slice(bEnd);

// ── 2) 定位改成「从末尾数第几条」
const lStart = s.indexOf('  /** 在眼前这批块里定位：序号直取优先，其次是词块。 */');
const lEnd = s.indexOf('  async function jumpToHit(hit, toastFn, quiet) {');
if (lStart < 0 || lEnd < 0) fail('找不到 locateInBlocks 范围');

const newLocate = L(
  '  /**',
  '   * 在已渲染的块里定位。分页列表只保留最近一段，所以必须「从末尾数」：',
  '   * 第 N 条（共 M 条）→ 从末尾数第 M - N 条。',
  '   * 这样跳最近的命中不需要加载任何东西，跳很旧的才触发分页。',
  '   */',
  '  function locateInBlocks(blocks, hit) {',
  '    if (!blocks.length) return null;',
  '    var total = Number(hit.total) || 0;',
  '    var ordinal = Number(hit.ordinal) || 0;',
  '    if (ordinal > 0 && total >= ordinal) {',
  '      var fromEnd = total - ordinal;',
  '      if (fromEnd >= 0 && fromEnd < blocks.length) return blocks[blocks.length - 1 - fromEnd];',
  '    }',
  '    var chunks = needleChunks(hit.needle);',
  '    for (var c = 0; c < chunks.length; c += 1) {',
  '      var chunk = chunks[c];',
  '      for (var i = 0; i < blocks.length; i += 1) {',
  '        if (normalizeText(blocks[i].textContent).indexOf(chunk) >= 0) return blocks[i];',
  '      }',
  '    }',
  '    return null;',
  '  }',
  '',
  '  /** 目标是否落在「已渲染的这一段之外」。 */',
  '  function beyondRendered(blocks, hit) {',
  '    var total = Number(hit.total) || 0;',
  '    var ordinal = Number(hit.ordinal) || 0;',
  '    if (!total || !ordinal) return false;',
  '    return total - ordinal >= blocks.length;',
  '  }',
  '',
  '',
);
s = s.slice(0, lStart) + newLocate + s.slice(lEnd);

// ── 3) jumpToHit：先试直接定位，超出渲染范围就往旧的方向翻页，再试
const jStart = s.indexOf('  async function jumpToHit(hit, toastFn, quiet) {');
const jEnd = s.indexOf('  // 滚到某个元素并高亮');
if (jStart < 0 || jEnd < 0) fail('找不到 jumpToHit 范围');

const newJump = L(
  '  async function jumpToHit(hit, toastFn, quiet) {',
  '    var scroller = conversationScroller();',
  '    var blocks = messageBlocks();',
  '    var target = locateInBlocks(blocks, hit);',
  '    if (target) {',
  '      revealEl(target, toastFn, quiet);',
  '      beacon("jump-hit", { via: "rendered", ordinal: hit.ordinal, total: hit.total, blocks: blocks.length });',
  '      return true;',
  '    }',
  '',
  '    // 超出了已渲染的一段：先按比例滚过去，再逐轮往旧的方向加载',
  '    if (scroller) {',
  '      var total = Math.max(Number(hit.total) || 1, 1);',
  '      var ratio = Math.min(Math.max((Number(hit.ordinal) || 1) / total, 0), 1);',
  '      var span = Math.max(scroller.scrollHeight - scroller.clientHeight, 0);',
  '      scroller.scrollTop = Math.max(0, Math.round(ratio * span) - 120);',
  '      await sleep(240);',
  '      blocks = messageBlocks();',
  '      target = locateInBlocks(blocks, hit);',
  '      if (target) {',
  '        revealEl(target, toastFn, quiet);',
  '        beacon("jump-hit", { via: "ratio", ordinal: hit.ordinal, total: hit.total, blocks: blocks.length });',
  '        return true;',
  '      }',
  '',
  '      if (beyondRendered(blocks, hit)) {',
  '        var need = Math.min(total, total - (Number(hit.ordinal) || 0) + 1);',
  '        var steps = [];',
  '        await loadEarlierUntil(scroller, need, function (info) { steps.push(info); });',
  '        blocks = messageBlocks();',
  '        target = locateInBlocks(blocks, hit);',
  '        if (target) {',
  '          revealEl(target, toastFn, quiet);',
  '          beacon("jump-hit", { via: "paged", ordinal: hit.ordinal, total: hit.total, blocks: blocks.length, rounds: steps.length });',
  '          return true;',
  '        }',
  '        beacon("jump-paged-miss", { ordinal: hit.ordinal, total: hit.total, blocks: blocks.length, steps: steps.slice(-3) });',
  '      }',
  '    }',
  '',
  '    beacon("jump-miss", {',
  '      ordinal: hit.ordinal,',
  '      total: hit.total,',
  '      blocks: messageBlocks().length,',
  '      hasScroller: !!scroller,',
  '      hasContent: !!document.querySelector("[data-conversation-content]"),',
  '      container: messageContainer() ? messageContainer().tagName + "." + String(messageContainer().className).slice(0, 30) : "",',
  '      needle: String(hit.needle || "").slice(0, 60),',
  '    });',
  '    if (!quiet && toastFn) toastFn("已滚到第 " + (hit.ordinal || "?") + " 条附近，但没找到那一条（列表只渲染了一部分）");',
  '    return false;',
  '  }',
  '',
  '',
);
s = s.slice(0, jStart) + newJump + s.slice(jEnd);

fs.writeFileSync('client.template.js', s);
console.log('分页列表定位已重写:');
for (const k of ['function messageContainer', 'function clickLoadEarlier', 'async function loadEarlierUntil', 'function beyondRendered', 'blocks.length - 1 - fromEnd']) {
  console.log('  ' + k + ': ' + (s.includes(k) ? 'OK' : '缺'));
}
