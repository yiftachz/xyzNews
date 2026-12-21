// DOM helpers. Feed data is only ever inserted with textContent / attributes, never innerHTML.
import { timeAgo, safeUrl } from './feed.js';

const ICONS = {
  article: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h11l3 3v13H5z"/><path d="M8 10h8M8 14h8M8 18h5"/></svg>',
  paper: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/></svg>',
  video: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9l5 3-5 3z"/></svg>',
  podcast: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  social: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>',
};

export function icon(type) {
  return ICONS[type] || ICONS.article;
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v; // static markup only (icons)
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

export function renderCard(item, now = Date.now()) {
  const href = safeUrl(item.url);
  const meta = el('div', { class: 'card-meta' },
    el('span', { html: icon(item.media_type), title: item.media_type }),
    el('span', { class: 'card-source' }, item.source_name),
    el('span', { 'aria-hidden': 'true' }, '·'),
    el('time', { datetime: item.published, title: new Date(item.published).toLocaleString() }, timeAgo(item.published, now)),
    item.label ? el('span', { class: 'chip-label' }, item.label) : null,
  );
  const body = el(href ? 'a' : 'div', href ? { class: 'card-link', href, target: '_blank', rel: 'noopener' } : { class: 'card-link' },
    el('h2', { class: 'card-title' }, item.title),
    item.summary ? el('p', { class: 'card-summary' }, item.summary) : null,
  );
  return el('article', { class: 'card', 'data-id': item.id }, meta, body);
}

let toastTimer;
export function toast(message, ms = 3500) {
  const t = document.getElementById('toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
