// A small part of Markdown, built as DOM nodes. Text never becomes HTML.

/** Blocks: { type: 'code' | 'head' | 'list' | 'para', ... } */
export function blocks(src) {
  const out = [], lines = src.split('\n');
  let para = [];
  const flush = () => { if (para.length) out.push({ type: 'para', text: para.join('\n') }); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], fence = /^\s*(`{3,}|~{3,})/.exec(l), head = /^#{1,6}\s+(.*)$/.exec(l), item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(l);
    if (fence) {
      flush();
      const body = [];
      while (++i < lines.length && !(lines[i].trim().startsWith(fence[1]) && /^[`~]+$/.test(lines[i].trim()))) body.push(lines[i]);
      out.push({ type: 'code', text: body.join('\n') });
    } else if (head) { flush(); out.push({ type: 'head', text: head[1] }); }
    else if (item) {
      flush();
      const ordered = /\d/.test(item[1]), last = out[out.length - 1];
      if (last?.type === 'list' && last.ordered === ordered) last.items.push(item[2]);
      else out.push({ type: 'list', ordered, start: ordered ? parseInt(item[1], 10) : 1, items: [item[2]] });
    } else if (!l.trim()) flush();
    else {
      const last = out[out.length - 1];
      if (!para.length && last?.type === 'list' && /^\s{2,}/.test(l)) last.items[last.items.length - 1] += `\n${l.trim()}`;
      else para.push(l);
    }
  }
  flush();
  return out;
}

/** Pieces of a line: { type: 'text' | 'code' | 'bold' | 'link', text, href? }. Only web links count as links. */
export function spans(src) {
  const out = [], re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"'`)]*[^\s<>"'`).,;:!?])/g;
  let at = 0;
  for (const m of src.matchAll(re)) {
    if (m.index > at) out.push({ type: 'text', text: src.slice(at, m.index) });
    if (m[1]) out.push({ type: 'code', text: m[1] });
    else if (m[2]) out.push({ type: 'bold', text: m[2] });
    else out.push({ type: 'link', text: m[3] || m[5], href: m[4] || m[5] });
    at = m.index + m[0].length;
  }
  if (at < src.length) out.push({ type: 'text', text: src.slice(at) });
  return out;
}

function inline(node, src) {
  for (const s of spans(src)) {
    if (s.type === 'text') { node.append(s.text); continue; }
    const e = document.createElement({ code: 'code', bold: 'strong', link: 'a' }[s.type]);
    e.textContent = s.text;
    if (s.href) { e.href = s.href; e.target = '_blank'; e.title = s.href; }
    node.append(e);
  }
  return node;
}

export function render(src) {
  return blocks(src).map((b) => {
    if (b.type === 'code') { const p = document.createElement('pre'), c = document.createElement('code'); c.textContent = b.text; p.append(c); return p; }
    if (b.type === 'list') {
      const l = document.createElement(b.ordered ? 'ol' : 'ul');
      if (b.ordered) l.start = b.start;
      l.append(...b.items.map((t) => inline(document.createElement('li'), t)));
      return l;
    }
    const e = inline(document.createElement(b.type === 'head' ? 'h3' : 'p'), b.text);
    e.style.whiteSpace = 'pre-wrap';
    return e;
  });
}
