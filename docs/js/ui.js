// DOM helpers. Feed data is only ever inserted with textContent / attributes, never innerHTML.
import { timeAgo, safeUrl } from './feed.js';

const ICONS = {
  article: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h11l3 3v13H5z"/><path d="M8 10h8M8 14h8M8 18h5"/></svg>',
  paper: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/></svg>',
  video: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9l5 3-5 3z"/></svg>',
  podcast: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  social: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>',
};
const THUMB_UP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11v9H4v-9zM7 11l4-7a2 2 0 0 1 3 2l-1 4h5a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7"/></svg>';
const INFO = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>';
const THUMB_DOWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 13V4h3v9zM17 13l-4 7a2 2 0 0 1-3-2l1-4H6a2 2 0 0 1-2-2.3l1.2-6A2 2 0 0 1 7.2 4H17"/></svg>';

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

export const DOWN_REASONS = [
  { kind: 'down-topic', label: 'Not interested in this topic' },
  { kind: 'down-source', label: 'Don’t trust this source' },
  { kind: 'down-seen', label: 'Already seen it' },
];

// entry: { item, explore, seen }. handlers: { onOpen(item), onUp(item, card), onDown(item, kind, card) }
// Thumbnails load straight from the publisher (no proxy), without a Referer header.
function thumbnail(item) {
  const src = item.image && safeUrl(item.image);
  if (!src || !src.startsWith('https://')) return null;
  const img = el('img', { class: 'thumb', src, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => img.remove());
  return img;
}

export function renderCard(entry, { now = Date.now(), vote = null, showImages = true, handlers }) {
  const { item } = entry;
  const href = safeUrl(item.url);
  const meta = el('div', { class: 'card-meta' },
    el('span', { html: icon(item.media_type), title: item.media_type }),
    el('span', { class: 'card-source' }, item.source_name),
    el('span', { 'aria-hidden': 'true' }, '·'),
    el('time', { datetime: item.published, title: new Date(item.published).toLocaleString() }, timeAgo(item.published, now)),
    item.label ? el('span', { class: 'chip-label' }, item.label) : null,
    entry.explore ? el('span', { class: 'chip-label explore', title: 'Outside your usual topics, picked so you can discover new things' }, 'Explore') : null,
    entry.seen ? el('span', { class: 'chip-label' }, 'Seen') : null,
  );
  const body = el(href ? 'a' : 'div', href ? { class: 'card-link', href, target: '_blank', rel: 'noopener' } : { class: 'card-link' },
    el('div', { class: 'card-text' },
      el('h2', { class: 'card-title' }, item.title),
      item.summary ? el('p', { class: 'card-summary' }, item.summary) : null),
    showImages ? thumbnail(item) : null,
  );
  body.addEventListener('click', () => handlers.onOpen(item));

  const info = el('button', { class: 'vote info', type: 'button', 'aria-label': 'Details: reliability and why you see this', 'aria-expanded': 'false', html: INFO });
  let details = null;
  info.addEventListener('click', () => {
    if (details) { details.remove(); details = null; info.setAttribute('aria-expanded', 'false'); return; }
    details = renderDetails(handlers.explain(entry));
    card.querySelector('.card-actions').after(details);
    info.setAttribute('aria-expanded', 'true');
  });
  const up = el('button', { class: 'vote', type: 'button', 'aria-label': 'More like this', 'aria-pressed': String(vote === 'up'), html: THUMB_UP });
  const down = el('button', { class: 'vote', type: 'button', 'aria-label': 'Less like this', 'aria-expanded': 'false', html: THUMB_DOWN });
  const reasons = el('div', { class: 'reasons', hidden: true, role: 'group', 'aria-label': 'Why less like this?' },
    ...DOWN_REASONS.map((r) => el('button', { class: 'reason', type: 'button', onclick: () => handlers.onDown(item, r.kind, card) }, r.label)),
    el('button', { class: 'reason cancel', type: 'button', onclick: () => toggleReasons(false) }, 'Cancel'),
  );
  const toggleReasons = (open) => {
    reasons.hidden = !open;
    down.setAttribute('aria-expanded', String(open));
  };
  up.addEventListener('click', () => {
    if (up.getAttribute('aria-pressed') === 'true') return;
    up.setAttribute('aria-pressed', 'true');
    handlers.onUp(item, card);
  });
  down.addEventListener('click', () => toggleReasons(reasons.hidden));

  const card = el('article', { class: 'card', 'data-id': item.id },
    meta, body, el('div', { class: 'card-actions' }, info, up, down), reasons);
  return card;
}

// info: { why, tier, tierName, tierNote, sourceName, label, labelNote, topics[] }
function renderDetails(info) {
  return el('div', { class: 'details' },
    el('p', { class: 'why' }, el('strong', {}, 'Why you’re seeing this: '), info.why),
    el('p', {},
      el('span', { class: `tier tier-${info.tier}`, title: `Reliability tier ${info.tier} of 4` }, `Tier ${info.tier}`),
      ' ', el('strong', {}, `${info.sourceName}: ${info.tierName}.`), ' ', info.tierNote || ''),
    info.label ? el('p', {}, el('span', { class: 'chip-label' }, info.label), ' ', info.labelNote) : null,
    info.topics.length ? el('p', { class: 'hint' }, `Topics: ${info.topics.join(', ')}`) : null,
  );
}

export function collapsedCard(message, onUndo) {
  return el('div', { class: 'card collapsed' },
    el('span', {}, message),
    onUndo ? el('button', { class: 'link-btn', type: 'button', onclick: onUndo }, 'Undo') : null);
}

let toastTimer;
export function toast(message, { ms = 3500, action = null } = {}) {
  const t = document.getElementById('toast');
  t.replaceChildren(el('span', {}, message));
  if (action) {
    t.append(el('button', { class: 'toast-action', type: 'button', onclick: () => { t.hidden = true; action.onClick(); } }, action.label));
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
