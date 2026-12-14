// Sofa 3D admin – dependency-free SPA.
import { spinFor } from '/shared/spins.js';
const $app = document.getElementById('app');
const $top = document.getElementById('top-right');

// ---------- utils ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'selected' || k === 'disabled') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const uid = () => Math.random().toString(36).slice(2, 8);
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
function toast(msg, err) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ''), 2600);
}
async function api(method, url, body) {
  const opts = { method, headers: {} };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.endsWith('/login')) { renderLogin(); throw new Error('Please log in'); }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
function copyBtn(getText) {
  return h('button', { class: 'small copy', onclick: async (e) => {
    await navigator.clipboard.writeText(getText()).catch(() => {});
    e.target.textContent = 'Copied ✓'; setTimeout(() => (e.target.textContent = 'Copy'), 1500);
  } }, 'Copy');
}

// ---------- routing ----------
window.addEventListener('hashchange', route);
async function route() {
  const me = await fetch('/api/me').then((r) => r.json());
  if (!me.loggedIn) return renderLogin();
  $top.replaceChildren(h('button', { class: 'link', onclick: async () => { await api('POST', '/api/logout'); renderLogin(); } }, 'Log out'));
  const m = location.hash.match(/^#\/p\/([\w-]+)/);
  if (m) return openEditor(m[1]);
  if (location.hash === '#/shopify') return renderSync();
  return renderList();
}

function renderLogin() {
  $top.replaceChildren();
  const pw = h('input', { type: 'password', placeholder: 'Admin password', autofocus: true });
  const submit = async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/login', { password: pw.value }); route(); }
    catch (err) { toast(err.message, true); }
  };
  $app.replaceChildren(h('form', { class: 'card login', onsubmit: submit },
    h('h2', {}, 'Sign in'), h('div', { class: 'stack' }, pw, h('button', { class: 'primary', type: 'submit' }, 'Sign in'))));
  pw.focus();
}

// ---------- product list ----------
async function renderList() {
  const items = await api('GET', '/api/products');
  const create = async () => {
    const name = prompt('Product name (e.g. "Oslo 3-seater sofa")');
    if (!name) return;
    const p = await api('POST', '/api/products', { name });
    location.hash = `#/p/${p.id}`;
  };
  $app.replaceChildren(
    h('div', { class: 'list-head' }, h('h2', {}, '360° products'),
      h('div', { class: 'row' }, h('button', { onclick: () => (location.hash = '#/shopify') }, '⇅ Shopify sync'), h('button', { class: 'primary', onclick: create }, '+ New product'))),
    h('div', { class: 'card', style: 'padding:0' },
      items.length ? h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Shopify handle'), h('th', {}, '360° views'), h('th', {}, 'Options'), h('th', {}, 'Variants'), h('th', {}, 'Updated'))),
        h('tbody', {}, items.map((p) => h('tr', { class: 'click', onclick: () => (location.hash = `#/p/${p.id}`) },
          h('td', {}, h('strong', {}, p.name)),
          h('td', { class: 'mono' }, p.handle || h('span', { class: 'muted' }, '—')),
          h('td', {}, !p.spins ? h('span', { class: 'pill warn' }, 'No images') : p.missing ? h('span', { class: 'pill warn' }, `${p.missing} variant(s) without one`) : h('span', { class: 'pill' }, `${p.spins} image set(s)`)),
          h('td', {}, p.options), h('td', {}, p.variants),
          h('td', { class: 'muted' }, new Date(p.updatedAt + 'Z').toLocaleString()))))
      ) : h('div', { class: 'empty' }, 'No products yet. Create one and upload the 360° renders for each fabric and colour.')));
}

// ---------- Shopify sync ----------
async function renderSync() {
  const [st, items] = await Promise.all([api('GET', '/api/shopify/status'), api('GET', '/api/products')]);
  const s = st.settings;
  const shopDomain = h('input', { value: s.shopDomain, placeholder: 'sabai.design (used when no Admin API token is set)' });
  const query = h('input', { value: s.query, placeholder: 'tag:"group:the-elevate-sofa"', disabled: !st.connected });
  const handles = h('textarea', { rows: 4, placeholder: 'One handle or product URL per line, e.g.\nthe-elevate-natural-96-sofa-in-hemp-blend' }, s.handles);
  const template = h('select', {}, h('option', { value: '' }, '— choose a fully set-up product —'),
    items.map((p) => h('option', { value: p.id, selected: p.id === s.templateId }, `${p.name}${p.handle ? ` (${p.handle})` : ''}`)));
  const auto = h('input', { type: 'checkbox', checked: s.autoSync });
  const $res = h('div');
  const current = () => ({ shopDomain: shopDomain.value.trim(), query: query.value.trim(), handles: handles.value, templateId: template.value, autoSync: auto.checked });
  const run = async (dryRun) => {
    try {
      await api('PUT', '/api/shopify/settings', current());
      $res.replaceChildren(h('p', { class: 'muted' }, dryRun ? 'Checking…' : 'Syncing…'));
      const r = await api('POST', '/api/shopify/sync', { dryRun });
      $res.replaceChildren(resultTable(r.results, dryRun));
      toast(dryRun ? 'Preview ready – nothing was changed' : 'Sync finished');
    } catch (e) { $res.replaceChildren(); toast(e.message, true); }
  };
  const how = { client: 'client credentials', oauth: 'Connect store', token: 'Admin token' }[st.mode];
  const conn = st.connected
    ? h('span', { class: 'pill' }, `Connected to ${st.shopName} (${how}) – read-only`)
    : st.mode ? h('span', { class: 'pill warn' }, `Admin API error: ${st.error}`)
      : h('span', { class: 'pill warn' }, 'Admin API not connected – using public product pages (published products only)');
  $app.replaceChildren(
    h('div', { class: 'list-head' }, h('h2', {}, 'Shopify sync'), h('a', { href: '#/' }, '← Products')),
    h('div', { class: 'card' },
      h('h3', {}, 'Connection'), h('p', { class: 'sub' }, conn),
      st.canInstall && st.mode !== 'token' ? h('div', { class: 'row', style: 'margin-bottom:8px' },
        h('button', { class: st.connected ? '' : 'primary', onclick: () => (location.href = '/api/shopify/install') }, st.installedAt ? 'Reconnect store' : 'Connect store'),
        st.installedAt ? h('button', { class: 'link', onclick: async () => { await api('DELETE', '/api/shopify/token'); renderSync(); } }, 'Disconnect') : null,
        h('span', { class: 'help' }, 'Opens Shopify to approve read-only product access (store owner or staff with app permissions).')) : null,
      h('p', { class: 'help' }, 'Sync only reads from Shopify. It creates or updates products in this app; it never edits your store or theme.'),
      !st.connected ? h('details', {}, h('summary', { class: 'help' }, 'How to connect the store'),
        h('ol', { class: 'help' },
          h('li', {}, 'Shopify Dev Dashboard → create an app for your store with only the read_products scope, and install it.'),
          h('li', {}, 'On Railway (sofa3d service → Variables) set SHOPIFY_SHOP=yourstore.myshopify.com plus SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET – or SHOPIFY_ADMIN_TOKEN if you have one.'),
          h('li', {}, 'Redeploy, then reload this page.'))) : null),
    h('div', { class: 'card' },
      h('h3', {}, 'What to sync'),
      h('div', { class: 'stack' },
        h('label', { class: 'f' }, 'Template – new products copy its options and viewer settings (each product gets its own 360° images)', template),
        h('label', { class: 'f' }, 'Shopify search (Admin API) – every matching product, drafts included', query),
        h('label', { class: 'f' }, 'And/or these handles', handles),
        h('label', { class: 'f' }, 'Store domain', shopDomain),
        h('label', { class: 'row', style: 'gap:6px' }, auto, 'Re-sync automatically every hour (new variants and new products are picked up)'),
        h('p', { class: 'help' }, 'Options Shopify doesn\'t have on a product (e.g. Fabric, Size) are fixed from its tags, like fabric:Recycled Velvet, size:96" and construction:Natural.',
          s.lastRun ? ` Last sync: ${new Date(s.lastRun.at).toLocaleString()} – ${s.lastRun.ok} ok, ${s.lastRun.errors} error(s).` : ''),
        h('div', { class: 'row' },
          h('button', { onclick: () => run(true) }, 'Preview (changes nothing)'),
          h('button', { class: 'primary', onclick: () => run(false) }, 'Sync now'),
          h('button', { onclick: async () => { await api('PUT', '/api/shopify/settings', current()); toast('Saved'); } }, 'Save settings')))),
    $res);
}
function resultTable(results, dryRun) {
  return h('div', { class: 'card', style: 'padding:0' }, h('table', {},
    h('thead', {}, h('tr', {}, ['Product', 'Result', 'Variants', 'Fixed from tags', 'Needs 360° images'].map((t) => h('th', {}, t)))),
    h('tbody', {}, results.map((r) => h('tr', { class: r.id ? 'click' : '', onclick: r.id ? () => (location.hash = `#/p/${r.id}`) : null },
      h('td', {}, h('strong', {}, r.title || r.handle), h('div', { class: 'mono muted' }, r.handle, r.status && r.status !== 'ACTIVE' ? ` · ${r.status.toLowerCase()}` : '')),
      h('td', {}, r.action === 'error' ? h('span', { class: 'pill warn' }, r.error) : h('span', { class: 'pill' }, dryRun ? `will be ${r.action}` : r.action)),
      h('td', {}, r.variants ?? '—', r.unmapped ? h('div', { class: 'pill warn' }, `${r.unmapped} not fully mapped`) : null),
      h('td', { class: 'muted' }, (r.fixed || []).join(' · ') || '—'),
      h('td', {}, r.unfilled?.length ? h('span', { class: 'pill warn' }, r.unfilled.length > 6 ? `${r.unfilled.length} variants` : r.unfilled.join(', ')) : r.action === 'error' ? '' : '✓'))))));
}

// ---------- editor ----------
const S = { product: null, tab: 'images', dirty: false, lastState: null, upload: null };
let $preview, $root;

async function openEditor(id) {
  const p = await api('GET', `/api/products/${id}`);
  S.product = p; S.dirty = false;
  $preview = h('iframe', { src: `/embed/${p.id}?ui=1&autorotate=0`, title: 'Preview' });
  $root = h('div');
  $app.replaceChildren($root);
  renderEditor();
}

window.addEventListener('message', (e) => {
  if (!$preview || e.source !== $preview.contentWindow) return;
  const d = e.data || {};
  if (d.type === 'sofa3d:state') { S.lastState = d.state; const s = document.getElementById('pv-state'); if (s) s.textContent = describeState(d.state); }
  if (d.type === 'sofa3d:ready' && S.restore) { $preview.contentWindow.postMessage({ type: 'sofa3d:setOptions', options: S.restore }, '*'); S.restore = null; }
});
const describeState = (st) => Object.entries(st.selections || {}).map(([k, v]) => `${k}: ${v}`).join(' · ') + (st.variantId ? `  →  variant ${st.variantId}` : '') + (st.spin ? `  ·  ${st.spin}` : '');

function markDirty() { S.dirty = true; document.querySelector('.ed-head')?.classList.add('dirty'); }
async function save() {
  const p = S.product;
  try {
    const r = await api('PUT', `/api/products/${p.id}`, { name: p.name, config: p.config });
    S.product = { ...p, ...r };
    S.dirty = false;
    document.querySelector('.ed-head')?.classList.remove('dirty');
    reloadPreview();
    toast('Saved');
  } catch (e) { toast(e.message, true); }
}
function reloadPreview() {
  S.restore = S.lastState?.selections || null;
  $preview.src = `/embed/${S.product.id}?ui=1&autorotate=0&t=${Date.now()}`;
}
window.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's' && S.product) { e.preventDefault(); save(); } });
window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

function renderEditor() {
  const p = S.product;
  const title = h('input', { class: 'title', value: p.name, oninput: (e) => { p.name = e.target.value; markDirty(); } });
  const del = async () => {
    if (!confirm(`Delete "${p.name}" and all its files?`)) return;
    await api('DELETE', `/api/products/${p.id}`); S.dirty = false; location.hash = '#/';
  };
  const duplicate = async () => {
    if (S.dirty) await save();
    const name = prompt('Name for the copy', p.name + ' (copy)');
    if (!name) return;
    const r = await api('POST', `/api/products/${p.id}/duplicate`, { name });
    toast('Duplicated – set its Shopify handle, import its variants and upload its 360° images');
    location.hash = `#/p/${r.id}`;
  };
  $root.replaceChildren(
    h('div', { class: 'ed-head' + (S.dirty ? ' dirty' : '') },
      h('a', { href: '#/', class: 'btn' }, '←'), title, h('span', { class: 'dirty-dot', title: 'Unsaved changes' }),
      h('button', { onclick: duplicate, title: 'Copy options and viewer settings to a new product (e.g. another size sold as a separate Shopify product). The 360° images are not copied.' }, 'Duplicate'),
      h('button', { class: 'danger', onclick: del }, 'Delete'),
      h('button', { class: 'primary', onclick: save, id: 'save-btn' }, 'Save')),
    h('div', { class: 'editor' },
      h('div', {}, h('div', { class: 'tabs', id: 'tabs' }), h('div', { id: 'tab-body' })),
      h('div', { class: 'preview' },
        h('div', { class: 'frame' }, $preview),
        h('div', { class: 'bar' }, h('span', { class: 'grow', id: 'pv-state' }, ''), h('button', { class: 'small', onclick: reloadPreview }, 'Reload')),
        h('p', { class: 'help' }, 'Preview uses the saved version. Press Save (Ctrl/⌘+S) to see your changes.'))));
  renderTab();
}

function renderTab() {
  const c = S.product.config;
  const tabs = [
    ['images', '360° images', c.spins.length], ['options', 'Options', c.options.length], ['variants', 'Shopify variants', c.variants.length], ['embed', 'Embed'],
  ];
  document.getElementById('tabs').replaceChildren(...tabs.map(([k, label, n]) =>
    h('button', { class: S.tab === k ? 'on' : '', onclick: () => { S.tab = k; renderTab(); } }, label, n != null ? h('span', { class: 'count' }, n) : null)));
  const body = document.getElementById('tab-body');
  const scroll = window.scrollY;
  body.replaceChildren(({ images: tabImages, options: tabOptions, variants: tabVariants, embed: tabEmbed })[S.tab]());
  window.scrollTo(0, scroll);
}

// ---------- tab: 360° images ----------
const IMAGE_RE = /\.(png|webp|jpe?g)$/i;
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

// Dropped folders are read too, so the renderer's folder (e.g. "MOSS VELVET") can be dropped as is.
async function droppedFiles(dt) {
  const entries = [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return { files: [...dt.files] };
  const files = [];
  let folder = null;
  const walk = async (entry) => {
    if (entry.isFile) return files.push(await new Promise((res, rej) => entry.file(res, rej)));
    folder ||= entry.name;
    const reader = entry.createReader();
    for (let batch; (batch = await new Promise((res, rej) => reader.readEntries(res, rej))).length;) for (const e of batch) await walk(e);
  };
  for (const e of entries) await walk(e);
  return { files, folder };
}
function dropZone(label, onFiles) {
  const input = h('input', { type: 'file', multiple: true, accept: '.png,.webp,.jpg,.jpeg', onchange: (e) => { onFiles({ files: [...e.target.files] }); e.target.value = ''; } });
  const z = h('label', { class: 'drop' }, input, label);
  z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('over'); });
  z.addEventListener('dragleave', () => z.classList.remove('over'));
  z.addEventListener('drop', async (e) => { e.preventDefault(); z.classList.remove('over'); onFiles(await droppedFiles(e.dataTransfer)); });
  return z;
}

// "MOSS0001.png … MOSS0024.png" -> "Moss"; a dropped folder's name wins
function setName(files, folder) {
  const raw = folder || files[0].name.replace(/\.[^.]+$/, '').replace(/[\s_-]*\d+$/, '');
  const name = raw.replace(/[_-]+/g, ' ').trim();
  return (name === name.toUpperCase() ? name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : name) || 'New image set';
}
// pre-select option values whose names appear in the set's name ("Moss Velvet" -> Colour: Moss)
function guessMatch(name) {
  const n = ` ${norm(name).replace(/[^a-z0-9"]+/g, ' ')} `;
  const match = {};
  for (const o of S.product.config.options) {
    const hit = o.values.filter((v) => [v.name, ...(v.aliases || [])].some((x) => n.includes(` ${norm(x).replace(/[^a-z0-9"]+/g, ' ').trim()} `)))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (hit) match[o.id] = hit.id;
  }
  return match;
}

function adopt(r) {
  S.product = { ...S.product, ...r, name: S.product.name };
  S.dirty = false;
  document.querySelector('.ed-head')?.classList.remove('dirty');
}

// Uploads in small batches so a 24-image set never hits request size limits; the server converts each to WebP.
async function uploadSet({ files, folder }, spin) {
  const imgs = files.filter((f) => IMAGE_RE.test(f.name)).sort(byName);
  if (!imgs.length) return toast('No images found – use .png (transparent), .webp or .jpg files', true);
  if (S.upload) return toast('An upload is already running', true);
  const id = S.product.id, replacing = !!spin;
  try {
    if (S.dirty) await save();
    S.upload = { spin: spin?.id, done: 0, total: imgs.length };
    if (!spin) {
      const name = setName(imgs, folder);
      const r = await api('POST', `/api/products/${id}/spins`, { name, match: guessMatch(name) });
      adopt(r); spin = r.spin; S.upload.spin = spin.id;
    }
    renderTab();
    const BATCH = 4;
    for (let i = 0; i < imgs.length; i += BATCH) {
      const fd = new FormData();
      imgs.slice(i, i + BATCH).forEach((f) => fd.append('files', f, f.name));
      const r = await api('POST', `/api/products/${id}/spins/${spin.id}/frames${i === 0 && replacing ? '?replace=1' : ''}`, fd);
      adopt(r);
      S.upload.done = Math.min(imgs.length, i + BATCH);
      renderTab();
    }
    toast(`Uploaded ${imgs.length} image(s) to "${spin.name}"`);
    reloadPreview();
  } catch (e) { toast(e.message, true); }
  S.upload = null;
  renderTab();
}

function frameUrl(frameId, size = 's') {
  const a = S.product.assets.find((x) => x.id === frameId);
  return a ? `${a.url}?s=${size}` : '';
}

function spinCard(spin) {
  const c = S.product.config;
  const up = S.upload?.spin === spin.id ? S.upload : null;
  const shows = c.variants.filter((v) => spinFor(c.spins, { ...c.defaults, ...v.selections }) === spin).length;
  const replace = h('input', { type: 'file', multiple: true, accept: '.png,.webp,.jpg,.jpeg', style: 'display:none',
    onchange: (e) => { if (confirm(`Replace the ${spin.frames.length} image(s) in "${spin.name}"?`)) uploadSet({ files: [...e.target.files] }, spin); e.target.value = ''; } });
  const del = async () => {
    if (!confirm(`Delete "${spin.name}" and its ${spin.frames.length} image(s)?`)) return;
    if (S.dirty) await save();
    try { adopt(await api('DELETE', `/api/products/${S.product.id}/spins/${spin.id}`)); reloadPreview(); renderTab(); } catch (e) { toast(e.message, true); }
  };
  const preview = () => $preview.contentWindow.postMessage({ type: 'sofa3d:setOptions', options: spin.match }, '*');
  return h('div', { class: 'spin-card' },
    h('div', { class: 'spin-head' },
      h('input', { value: spin.name, 'aria-label': 'Image set name', oninput: (e) => { spin.name = e.target.value; markDirty(); } }),
      h('span', { class: 'pill' + (spin.frames.length ? '' : ' warn') }, `${spin.frames.length} angle${spin.frames.length === 1 ? '' : 's'}`),
      h('span', { style: 'flex:1' }),
      h('button', { class: 'small', onclick: preview, disabled: !spin.frames.length || S.dirty, title: S.dirty ? 'Save first' : 'Show this set in the preview' }, 'Preview'),
      h('button', { class: 'small', onclick: () => replace.click(), disabled: !!S.upload }, 'Replace images'), replace,
      h('button', { class: 'small danger', onclick: del, disabled: !!S.upload }, 'Delete')),
    h('div', { class: 'spin-match' },
      h('span', { class: 'help' }, 'Shows when'),
      c.options.length ? c.options.map((o) => h('label', { class: 'f' }, o.name,
        h('select', { onchange: (e) => { if (e.target.value) spin.match[o.id] = e.target.value; else delete spin.match[o.id]; markDirty(); } },
          h('option', { value: '' }, `Any ${o.name.toLowerCase()}`),
          o.values.map((v) => h('option', { value: v.id, selected: spin.match[o.id] === v.id }, v.name)))))
        : h('span', { class: 'help' }, 'always – import the Shopify variants to choose which options it belongs to'),
      c.variants.length ? h('span', { class: 'help' }, `· used by ${shows} of ${c.variants.length} variant(s)`) : null),
    up ? h('div', { class: 'upload-bar' }, h('progress', { max: up.total, value: up.done }), `Uploading and converting ${up.done} / ${up.total}…`) : null,
    spin.frames.length ? h('div', { class: 'strip' }, spin.frames.map((f, i) =>
      h('img', { src: frameUrl(f), loading: 'lazy', alt: `Angle ${i + 1}`, title: `Angle ${i + 1} – ${S.product.assets.find((a) => a.id === f)?.name || ''}` })))
      : !up ? h('p', { class: 'help' }, 'No images yet – use Replace images.') : null);
}

function tabImages() {
  const c = S.product.config;
  const missing = c.variants.filter((v) => !spinFor(c.spins, { ...c.defaults, ...v.selections }));
  const maxFrames = Math.max(0, ...c.spins.map((s) => s.frames.length));
  const bg = c.viewer.background || '#ffffff';
  return h('div', {},
    h('div', { class: 'card' },
      h('h3', {}, '360° image sets'),
      h('p', { class: 'sub' }, 'One set = every angle of one look, e.g. the Elevate in Moss Recycled Velvet. Drop the renderer’s folder (or select all its images): ',
        'they’re ordered by file name (MOSS0001, MOSS0002 …) and converted to fast-loading WebP. Transparent PNGs work best – the background colour is added below.'),
      dropZone(S.upload ? 'Uploading…' : 'Drop a folder of angle images here, or click to choose files – creates a new set', (r) => uploadSet(r)),
      c.variants.length ? h('p', { class: 'help', style: 'margin:10px 0 0' },
        missing.length ? h('span', { class: 'pill warn' }, `${missing.length} of ${c.variants.length} variant(s) have no 360° view`) : h('span', { class: 'pill' }, `Every variant has a 360° view`),
        missing.length ? ` – ${missing.slice(0, 8).map((v) => v.title).join(', ')}${missing.length > 8 ? '…' : ''}` : '') : null),
    c.spins.length ? h('div', { style: 'margin-top:14px' }, c.spins.map(spinCard)) : null,
    h('div', { class: 'card', style: 'margin-top:14px' },
      h('h3', {}, 'Viewer'),
      h('div', { class: 'row' },
        h('label', { class: 'f' }, 'Background', h('div', { class: 'row', style: 'gap:6px;align-items:center' },
          h('input', { type: 'color', value: bg === 'transparent' ? '#ffffff' : bg, disabled: bg === 'transparent', 'aria-label': 'Background colour',
            oninput: (e) => { c.viewer.background = e.target.value; markDirty(); } }),
          h('label', { class: 'row', style: 'gap:4px;align-items:center;color:var(--ink)' },
            h('input', { type: 'checkbox', checked: bg === 'transparent', onchange: (e) => { c.viewer.background = e.target.checked ? 'transparent' : (c.viewer._bg || '#ffffff'); markDirty(); renderTab(); } }), 'Transparent'))),
        h('label', { class: 'f' }, 'First angle shown', h('select', { onchange: (e) => { c.viewer.startFrame = +e.target.value; markDirty(); } },
          Array.from({ length: Math.max(1, maxFrames) }, (_, i) => h('option', { value: i, selected: (c.viewer.startFrame || 0) === i }, `Angle ${i + 1}`)))),
        h('label', { class: 'f' }, 'Drag direction', h('select', { onchange: (e) => { c.viewer.reverse = e.target.value === '1'; markDirty(); } },
          h('option', { value: '0', selected: !c.viewer.reverse }, 'Normal'), h('option', { value: '1', selected: !!c.viewer.reverse }, 'Reversed'))),
        h('label', { class: 'f' }, 'Auto-rotate', h('select', { onchange: (e) => { c.viewer.autoRotate = e.target.value === '1'; markDirty(); } },
          h('option', { value: '0', selected: !c.viewer.autoRotate }, 'Off'), h('option', { value: '1', selected: c.viewer.autoRotate }, 'On')))),
      h('p', { class: 'help' }, 'Reverse the drag direction if dragging right turns the product the wrong way for a set of renders.')));
}

// ---------- tab: options ----------
function valueEditor(opt, v, rerenderOpt) {
  return h('div', { class: 'val' },
    h('div', { class: 'val-head' },
      h('input', { value: v.name, placeholder: 'Value name (as in Shopify)', oninput: (e) => { v.name = e.target.value; markDirty(); } }),
      h('input', { value: (v.aliases || []).join(', '), placeholder: 'Aliases (other spellings), comma separated',
        oninput: (e) => { v.aliases = e.target.value.split(',').map((s) => s.trim()).filter(Boolean); markDirty(); } }),
      h('button', { class: 'small danger', title: 'Delete value', onclick: () => { if (!confirm(`Delete value "${v.name}"?`)) return; opt.values.splice(opt.values.indexOf(v), 1); markDirty(); rerenderOpt(); } }, '×')));
}

function optionEditor(opt) {
  const c = S.product.config;
  const el = h('div', { class: 'opt' });
  const rerender = () => el.replaceWith(optionEditor(opt));
  const move = (d) => { const i = c.options.indexOf(opt); const j = i + d; if (j < 0 || j >= c.options.length) return; [c.options[i], c.options[j]] = [c.options[j], c.options[i]]; markDirty(); renderTab(); };
  const remove = () => {
    if (!confirm(`Delete option "${opt.name}" and its values?`)) return;
    c.options.splice(c.options.indexOf(opt), 1); delete c.defaults[opt.id];
    c.spins.forEach((s) => delete s.match[opt.id]);
    markDirty(); renderTab();
  };
  el.append(
    h('div', { class: 'opt-head' },
      h('input', { value: opt.name, placeholder: 'Option name (e.g. Fabric)', oninput: (e) => { opt.name = e.target.value; markDirty(); } }),
      h('label', { class: 'help' }, 'Default '),
      h('select', { onchange: (e) => { c.defaults[opt.id] = e.target.value; markDirty(); } },
        opt.values.map((v) => h('option', { value: v.id, selected: c.defaults[opt.id] === v.id }, v.name || '(unnamed)'))),
      h('span', { style: 'flex:1' }),
      h('button', { class: 'small', onclick: () => move(-1), title: 'Move up' }, '↑'),
      h('button', { class: 'small', onclick: () => move(1), title: 'Move down' }, '↓'),
      h('button', { class: 'small danger', onclick: remove }, 'Delete')),
    ...opt.values.map((v) => valueEditor(opt, v, rerender)),
    h('div', { class: 'val' }, h('button', { class: 'small', onclick: () => { opt.values.push({ id: uid(), name: '', aliases: [] }); markDirty(); rerender(); } }, '+ Add value')));
  return el;
}

function tabOptions() {
  const c = S.product.config;
  const presets = [['Fabric'], ['Colour'], ['Size']];
  return h('div', {},
    h('div', { class: 'card' },
      h('h3', {}, 'Options'),
      h('p', { class: 'sub' }, 'Mirror your Shopify options (Fabric, Colour, Size…). Each 360° image set says which values it shows; options that don’t change the look can stay “Any”. ',
        'Tip: import variants from Shopify first – options and values are created for you.'),
      h('div', { class: 'row' },
        presets.filter(([n]) => !c.options.some((o) => norm(o.name) === norm(n))).map(([n]) =>
          h('button', { onclick: () => { c.options.push({ id: uid(), name: n, values: [] }); markDirty(); renderTab(); } }, '+ ' + n)),
        h('button', { onclick: () => { c.options.push({ id: uid(), name: 'New option', values: [] }); markDirty(); renderTab(); } }, '+ Custom option'))),
    h('div', { style: 'margin-top:14px' }, c.options.map(optionEditor)));
}

// ---------- tab: variants ----------
function tabVariants() {
  const c = S.product.config;
  c.shopify ||= { shopDomain: '', handle: '' };
  const shop = h('input', { value: c.shopify.shopDomain || '', placeholder: 'yourstore.com or yourstore.myshopify.com', oninput: (e) => { c.shopify.shopDomain = e.target.value.trim(); markDirty(); } });
  const handle = h('input', { value: c.shopify.handle || '', placeholder: 'product-handle', oninput: (e) => { c.shopify.handle = e.target.value.trim(); markDirty(); } });
  const json = h('textarea', { rows: 6, placeholder: 'Paste the contents of https://yourstore.com/products/HANDLE.js here' });
  const doImport = async (body) => {
    try {
      if (S.dirty) await save();
      const r = await api('POST', `/api/products/${S.product.id}/import-variants`, body);
      S.product.config = r.config; S.dirty = false;
      toast(`Imported ${r.imported.variants} variants (${r.imported.options.join(', ')})`);
      reloadPreview(); renderTab();
    } catch (e) { toast(e.message, true); }
  };
  const unmapped = c.variants.filter((v) => c.options.some((o) => !v.selections?.[o.id])).length;
  const missingIds = c.variants.filter((v) => !v.id).length;
  const generate = () => {
    const opts = c.options.filter((o) => o.values.length);
    if (!opts.length) return toast('Add options and values first (Options tab)', true);
    const total = opts.reduce((n, o) => n * o.values.length, 1);
    if (total > 2048 && !confirm(`${total} combinations is more than Shopify's 2,048 variant limit. Continue?`)) return;
    const key = (sel) => opts.map((o) => sel?.[o.id] || '').join('|');
    const have = new Set(c.variants.map((v) => key(v.selections)));
    let added = 0;
    const rec = (i, sel) => {
      if (i === opts.length) {
        if (!have.has(key(sel))) {
          c.variants.push({ id: '', title: opts.map((o) => o.values.find((x) => x.id === sel[o.id]).name).join(' / '), options: [], selections: { ...sel }, manual: true });
          added++;
        }
        return;
      }
      for (const v of opts[i].values) rec(i + 1, { ...sel, [opts[i].id]: v.id });
    };
    rec(0, {});
    markDirty(); renderTab();
    if (!added) return toast('All combinations already exist');
    if (c.shopify?.handle) fillIds(false, added);
    else toast(`Added ${added} combination(s) – set the Shopify handle above, then "Fill IDs from Shopify"`);
  };
  const fillIds = async (prune, added) => {
    try {
      if (S.dirty) await save();
      const r = await api('POST', `/api/products/${S.product.id}/fill-variant-ids`, { prune });
      S.product.config = r.config; S.dirty = false;
      const parts = [added ? `Added ${added} combination(s)` : null, `${r.filled} variant ID(s) filled from Shopify`,
        prune ? `${r.removed} row(s) not in Shopify removed` : r.stillMissing ? `${r.stillMissing} row(s) don't exist in Shopify` : null,
        r.shopifyNotInTable ? `${r.shopifyNotInTable} Shopify variant(s) have no row – use Import variants` : null].filter(Boolean);
      toast(parts.join(' · '));
      reloadPreview(); renderTab();
    } catch (e) { toast(e.message, true); }
  };
  const preview = (v) => { if (!v.id || S.dirty) { $preview.contentWindow.postMessage({ type: 'sofa3d:setOptions', options: Object.fromEntries(Object.entries(v.selections || {})) }, '*'); return; } $preview.contentWindow.postMessage({ type: 'sofa3d:setVariant', variantId: v.id }, '*'); S.activeVariant = v.id; document.querySelectorAll('.vt tr').forEach((tr) => tr.classList.toggle('active', tr.dataset.id === v.id)); };
  const newIdInput = h('input', { placeholder: 'Variant ID', class: 'mono', style: 'width:180px' });

  return h('div', {},
    h('div', { class: 'card' },
      h('h3', {}, 'Import from Shopify'),
      h('p', { class: 'sub' }, 'Pulls every variant ID and its option values from the product page – no Shopify app or token needed for published products. Options and values are created automatically and variants are matched by name.'),
      h('div', { class: 'row' },
        h('label', { class: 'f grow' }, 'Store domain', shop),
        h('label', { class: 'f grow' }, 'Product handle', handle),
        h('button', { class: 'primary', onclick: () => doImport({ shopDomain: c.shopify.shopDomain, handle: c.shopify.handle }) }, 'Import variants')),
      h('details', { style: 'margin-top:10px' }, h('summary', { class: 'help' }, 'Store password-protected or product not published? Paste the product JSON instead'),
        h('div', { class: 'stack', style: 'margin-top:8px' }, json,
          h('button', { onclick: () => doImport({ productJson: json.value }) }, 'Import pasted JSON')))),
    h('div', { class: 'card' },
      h('h3', {}, `Variant mapping (${c.variants.length})`),
      h('p', { class: 'sub' }, 'Each Shopify variant ID → its option values, which pick the 360° image set it shows. ',
        unmapped ? h('span', { class: 'pill warn' }, `${unmapped} variant(s) not fully mapped`) : c.variants.length ? h('span', { class: 'pill' }, 'All mapped') : null, ' ',
        h('span', { class: 'pill warn', id: 'missing-ids', style: missingIds ? '' : 'display:none' }, `${missingIds} row(s) missing a variant ID`),
        ' Click a row to preview it.'),
      h('div', { class: 'row', style: 'margin-bottom:10px' },
        h('button', { onclick: generate, title: 'One row per combination of option values; IDs are filled from Shopify when the handle is set' }, '⊞ Generate all combinations'),
        h('button', { onclick: () => fillIds(false), disabled: !c.shopify?.handle, title: 'Look up each row in the Shopify product and fill its variant ID' }, '⇣ Fill IDs from Shopify'),
        missingIds ? h('button', { onclick: () => fillIds(true), disabled: !c.shopify?.handle, title: 'Fill IDs, then delete rows whose combination is not sold in Shopify' }, 'Remove rows not in Shopify') : null,
        h('span', { class: 'help' }, 'Or find an ID in Shopify admin → Products → product → click a variant → the number at the end of the URL.')),
      c.variants.length ? h('div', { class: 'vt' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Variant ID'), h('th', {}, 'Shopify title'), c.options.map((o) => h('th', {}, o.name)), h('th', {}, '360° view'), h('th', {}))),
        h('tbody', {}, c.variants.map((v) => h('tr', { 'data-id': v.id, class: S.activeVariant === v.id ? 'active' : '', onclick: (e) => { if (e.target.tagName !== 'SELECT' && e.target.tagName !== 'BUTTON') preview(v); } },
          h('td', {}, h('input', { class: 'mono', value: v.id, placeholder: 'Paste Shopify variant ID', style: 'width:160px;padding:4px 6px;font-size:12px' + (v.id ? '' : ';border-color:#e6a23c'),
            onchange: (e) => {
              const id = e.target.value.trim().replace(/^gid:\/\/shopify\/ProductVariant\//, '');
              if (id && !/^\d+$/.test(id)) { toast('Variant IDs are numbers (find them in the variant URL in Shopify admin)', true); e.target.value = v.id; return; }
              if (id && c.variants.some((x) => x !== v && x.id === id)) { toast('That variant ID is already used on another row', true); e.target.value = v.id; return; }
              v.id = id; e.target.value = id; e.target.style.borderColor = id ? '' : '#e6a23c'; v.manual = true; markDirty();
              const n = c.variants.filter((x) => !x.id).length, pill = document.getElementById('missing-ids');
              if (pill) { pill.textContent = `${n} row(s) missing a variant ID`; pill.style.display = n ? '' : 'none'; }
            } })),
          h('td', {}, v.title),
          c.options.map((o) => h('td', { class: v.selections?.[o.id] ? '' : 'unmapped' },
            h('select', { onchange: (e) => { v.selections ||= {}; if (e.target.value) v.selections[o.id] = e.target.value; else delete v.selections[o.id]; v.manual = true; markDirty(); } },
              h('option', { value: '' }, '—'),
              o.values.map((val) => h('option', { value: val.id, selected: v.selections?.[o.id] === val.id }, val.name))))),
          h('td', {}, spinFor(c.spins, { ...c.defaults, ...v.selections })?.name || h('span', { class: 'pill warn' }, 'none')),
          h('td', {}, h('button', { class: 'small danger', onclick: () => { c.variants.splice(c.variants.indexOf(v), 1); markDirty(); renderTab(); } }, '×'))))))) : h('div', { class: 'empty' }, 'No variants yet – import from Shopify or add one manually.'),
      h('div', { class: 'row', style: 'margin-top:10px' }, newIdInput,
        h('button', { onclick: () => { const id = newIdInput.value.trim(); if (!/^\d+$/.test(id)) return toast('Variant IDs are numbers', true); if (c.variants.some((v) => v.id === id)) return toast('Already exists', true); c.variants.push({ id, title: '(manual)', options: [], selections: {}, manual: true }); markDirty(); renderTab(); } }, '+ Add variant manually'))));
}

// ---------- tab: embed ----------
function tabEmbed() {
  const p = S.product, c = p.config, base = location.origin;
  const themeSnippet = `<div data-sofa3d-handle="{{ product.handle }}"
     data-variant="{{ product.selected_or_first_available_variant.id }}"
     data-aspect="4/3"></div>
<script src="${base}/embed.js" defer></script>`;
  const fixedSnippet = `<div data-sofa3d="${p.id}" data-aspect="4/3"></div>
<script src="${base}/embed.js" defer></script>`;
  const iframe = `<iframe src="${base}/embed/${p.id}" style="width:100%;aspect-ratio:4/3;border:0" allow="fullscreen" loading="lazy"></iframe>`;
  const jsApi = `// From any theme script (custom variant pickers, apps, etc.)
Sofa3D.setVariant(46123456789012);
Sofa3D.setOptions({ Fabric: 'Boucle', Colour: 'Sage', Size: '3 Seater', Construction: 'Chaise Left' });

// Low level, if you embed the iframe yourself:
iframe.contentWindow.postMessage({ type: 'sofa3d:setVariant', variantId: '46123456789012' }, '${base}');`;
  const block = (title, sub, code) => h('div', { class: 'card' }, copyBtn(() => code), h('h3', {}, title), h('p', { class: 'sub' }, sub), h('pre', { class: 'code' }, code));
  return h('div', {},
    !c.shopify?.handle ? h('div', { class: 'card' }, h('span', { class: 'pill warn' }, 'No Shopify handle set'), ' Set it in “Shopify variants” so the universal snippet can find this product.') : null,
    block('1 · Universal theme snippet (recommended)', 'Add once to your product template (Custom Liquid block or main-product section). Products with 360° images show the viewer; others show nothing. Variant clicks are detected automatically.', themeSnippet),
    block('2 · This product only', 'Use on a specific page or a theme without Liquid access.', fixedSnippet),
    block('3 · Plain iframe', 'Static embed. Add ?variant=ID to pre-select, ?ui=1 for built-in option buttons, ?bg=ffffff (or ?bg=transparent) to override the background.', iframe),
    block('JavaScript API', 'For custom themes or headless storefronts.', jsApi),
    h('div', { class: 'card' }, h('h3', {}, 'Links'), h('p', {},
      h('a', { href: `/embed/${p.id}?ui=1`, target: '_blank' }, 'Open standalone viewer ↗'), ' · ',
      h('a', { href: `/demo/?product=${p.id}`, target: '_blank' }, 'Open mock Shopify page ↗'))));
}

route();
