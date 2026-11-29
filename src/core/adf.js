// Helpers for Atlassian Document Format (ADF), the JSON format Jira uses for
// rich text such as issue descriptions and comments.
//
// adfToText turns ADF into plain text that keeps the structure we care about
// (headings, bullets, task items, numbered steps), so the readiness checks can
// work on simple strings.
//
// textToAdf goes the other way for the small subset of markdown we write back
// into Jira: "## Heading", "- bullet", "1. step", "[ ] task" and paragraphs.

const BLOCK_TYPES = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'codeBlock',
  'panel',
  'rule',
  'mediaSingle',
  'table',
  'tableRow',
  'expand',
  'decisionList',
  'decisionItem',
]);

export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  const lines = [];
  walk(node, lines, { listDepth: 0 });
  return lines
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function inlineText(node) {
  if (!node) return '';
  switch (node.type) {
    case 'text':
      if (node.marks && node.marks.some((m) => m.type === 'code')) return '`' + node.text + '`';
      return node.text || '';
    case 'hardBreak':
      return '\n';
    case 'mention':
      return node.attrs && node.attrs.text ? node.attrs.text : '@someone';
    case 'emoji':
      return node.attrs && node.attrs.text ? node.attrs.text : '';
    case 'inlineCard':
    case 'blockCard':
      return node.attrs && node.attrs.url ? node.attrs.url : '';
    case 'status':
      return node.attrs && node.attrs.text ? `[${node.attrs.text}]` : '';
    case 'date':
      return node.attrs && node.attrs.timestamp
        ? new Date(Number(node.attrs.timestamp)).toISOString().slice(0, 10)
        : '';
    default:
      return (node.content || []).map(inlineText).join('');
  }
}

function walk(node, lines, state) {
  if (!node) return;
  const kids = node.content || [];
  switch (node.type) {
    case 'doc':
      kids.forEach((k) => walk(k, lines, state));
      return;
    case 'heading': {
      const level = Math.min(Math.max((node.attrs && node.attrs.level) || 2, 1), 6);
      lines.push('');
      lines.push('#'.repeat(level) + ' ' + kids.map(inlineText).join('').trim());
      return;
    }
    case 'paragraph':
      lines.push(kids.map(inlineText).join(''));
      return;
    case 'bulletList':
    case 'orderedList': {
      let n = (node.attrs && node.attrs.order) || 1;
      kids.forEach((item) => {
        const prefix = node.type === 'orderedList' ? `${n++}. ` : '- ';
        listItem(item, lines, state, prefix);
      });
      return;
    }
    case 'taskList':
      kids.forEach((item) => {
        const done = item.attrs && item.attrs.state === 'DONE';
        listItem(item, lines, state, done ? '[x] ' : '[ ] ');
      });
      return;
    case 'decisionList':
      kids.forEach((item) => listItem(item, lines, state, 'Decision: '));
      return;
    case 'codeBlock':
      lines.push('```');
      lines.push(kids.map(inlineText).join(''));
      lines.push('```');
      return;
    case 'rule':
      lines.push('---');
      return;
    case 'table':
      kids.forEach((row) => {
        const cells = (row.content || []).map((cell) => adfToText({ type: 'doc', content: cell.content || [] }).replace(/\n+/g, ' '));
        lines.push('| ' + cells.join(' | ') + ' |');
      });
      return;
    default:
      if (BLOCK_TYPES.has(node.type) || kids.length) {
        kids.forEach((k) => walk(k, lines, state));
      } else {
        const t = inlineText(node);
        if (t) lines.push(t);
      }
  }
}

function listItem(item, lines, state, prefix) {
  const indent = '  '.repeat(state.listDepth);
  const kids = item.content || [];
  // Task and decision items hold inline content directly.
  if (item.type === 'taskItem' || item.type === 'decisionItem') {
    lines.push(indent + prefix + kids.map(inlineText).join('').trim());
    return;
  }
  let first = true;
  kids.forEach((k) => {
    if (first && k.type === 'paragraph') {
      lines.push(indent + prefix + (k.content || []).map(inlineText).join('').trim());
      first = false;
    } else {
      walk(k, lines, { listDepth: state.listDepth + 1 });
    }
  });
  if (first) lines.push(indent + prefix.trim());
}

// ---------------------------------------------------------------------------
// Plain text / mini-markdown -> ADF
// ---------------------------------------------------------------------------

function textNodes(line) {
  // Support `code` spans and [label](url) links; everything else is plain text.
  const out = [];
  const re = /(`[^`]+`)|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let last = 0;
  let m;
  while ((m = re.exec(line))) {
    if (m.index > last) out.push({ type: 'text', text: line.slice(last, m.index) });
    if (m[1]) out.push({ type: 'text', text: m[1].slice(1, -1), marks: [{ type: 'code' }] });
    else out.push({ type: 'text', text: m[2], marks: [{ type: 'link', attrs: { href: m[3] } }] });
    last = re.lastIndex;
  }
  if (last < line.length) out.push({ type: 'text', text: line.slice(last) });
  return out.filter((n) => n.text.length > 0);
}

export function textToAdf(text) {
  const content = [];
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  let list = null; // { type, items }
  const flush = () => {
    if (!list) return;
    if (list.type === 'taskList') {
      content.push({
        type: 'taskList',
        attrs: { localId: rid() },
        content: list.items.map((it) => ({
          type: 'taskItem',
          attrs: { localId: rid(), state: it.done ? 'DONE' : 'TODO' },
          content: textNodes(it.text),
        })),
      });
    } else {
      content.push({
        type: list.type,
        ...(list.type === 'orderedList' ? { attrs: { order: 1 } } : {}),
        content: list.items.map((it) => ({
          type: 'listItem',
          content: [{ type: 'paragraph', content: textNodes(it.text) }],
        })),
      });
    }
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m;
    if (!line.trim()) {
      flush();
      continue;
    }
    if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
      flush();
      content.push({ type: 'heading', attrs: { level: m[1].length }, content: textNodes(m[2]) });
    } else if ((m = line.match(/^\s*\[( |x)\]\s+(.*)$/i))) {
      if (!list || list.type !== 'taskList') flush(), (list = { type: 'taskList', items: [] });
      list.items.push({ text: m[2], done: m[1].toLowerCase() === 'x' });
    } else if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
      if (!list || list.type !== 'bulletList') flush(), (list = { type: 'bulletList', items: [] });
      list.items.push({ text: m[1] });
    } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      if (!list || list.type !== 'orderedList') flush(), (list = { type: 'orderedList', items: [] });
      list.items.push({ text: m[1] });
    } else {
      flush();
      content.push({ type: 'paragraph', content: textNodes(line) });
    }
  }
  flush();
  return { type: 'doc', version: 1, content };
}

// Append ADF content from `extra` to an existing ADF document (or null).
export function appendAdf(existing, extra) {
  const base = existing && existing.type === 'doc' ? existing : { type: 'doc', version: 1, content: [] };
  return { type: 'doc', version: 1, content: [...(base.content || []), ...(extra.content || [])] };
}

let counter = 0;
function rid() {
  counter = (counter + 1) % 1e6;
  return `h${Date.now().toString(36)}${counter.toString(36)}`;
}
