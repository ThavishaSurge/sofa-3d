import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../src/server.js';
import sharp from 'sharp';
import { fakeShopifyProduct } from '../scripts/seed-demo.js';
import { spinFor } from '../public/shared/spins.js';

let server, base, shop, shopBase, cookie = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sofa3d-test-'));
// a transparent 1600×1200 render, like the ones the 3D artist sends
const frame = (shade) => sharp({ create: { width: 1600, height: 1200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([{ input: { create: { width: 900, height: 400, channels: 4, background: { r: shade, g: 80, b: 60, alpha: 1 } } }, left: 350, top: 500 }])
  .png().toBuffer();

async function call(method, url, body, { auth = true } = {}) {
  const opts = { method, headers: auth ? { cookie } : {} };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch(base + url, opts);
  const sc = res.headers.get('set-cookie');
  if (sc && sc.startsWith('sofa3d_session=')) cookie = sc.split(';')[0];
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}

before(async () => {
  const { app } = createApp({ DATA_DIR: dataDir, ADMIN_PASSWORD: 'secret', FRAME_ANCESTORS: 'https://shop.example.com https://admin.shopify.com' });
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  // mock Shopify storefront serving /products/<handle>.js
  shop = http.createServer((req, res) => {
    const m = req.url.match(/^\/products\/([\w-]+)\.js$/);
    if (!m || m[1] === 'missing') { res.statusCode = 404; return res.end('{}'); }
    res.setHeader('Content-Type', 'application/json');
    if (m[1].startsWith('velvet-')) return res.end(JSON.stringify(velvetJs(m[1], ['Moss', 'Ash'])));
    res.end(JSON.stringify(fakeShopifyProduct(m[1])));
  }).listen(0);
  shopBase = `http://127.0.0.1:${shop.address().port}`;
});
after(() => { server.close(); shop.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

let pid;
test('admin API requires login', async () => {
  assert.equal((await call('GET', '/api/products', undefined, { auth: false })).status, 401);
  assert.equal((await call('POST', '/api/login', { password: 'nope' })).status, 401);
  assert.equal((await call('POST', '/api/login', { password: 'secret' })).status, 200);
  assert.ok(cookie);
  assert.equal((await call('GET', '/api/me')).json.loggedIn, true);
});

let spinId;
test('create product and upload a 360° image set', async () => {
  const p = await call('POST', '/api/products', { name: 'Test Sofa' });
  assert.equal(p.status, 201);
  pid = p.json.id;
  const sp = await call('POST', `/api/products/${pid}/spins`, { name: 'Moss', match: { nope: 'x' } });
  assert.equal(sp.status, 201);
  assert.deepEqual(sp.json.spin.match, {}, 'unknown options are dropped');
  spinId = sp.json.spin.id;
  const fd = new FormData();
  // sent out of order: the set is sorted by file name, numbers compared as numbers
  for (const [n, shade] of [['MOSS10.png', 30], ['MOSS2.png', 20], ['MOSS1.png', 10]]) fd.append('files', new Blob([await frame(shade)]), n);
  fd.append('files', new Blob(['nope']), 'evil.exe');
  const up = await call('POST', `/api/products/${pid}/spins/${spinId}/frames`, fd);
  assert.equal(up.status, 201, JSON.stringify(up.json));
  assert.equal(up.json.assets.length, 3, 'unsupported file is skipped');
  const names = up.json.config.spins[0].frames.map((id) => up.json.assets.find((a) => a.id === id).name);
  assert.deepEqual(names, ['MOSS1.webp', 'MOSS2.webp', 'MOSS10.webp']);
  const url = up.json.assets[0].url;
  const large = await fetch(base + url);
  assert.equal(large.status, 200);
  assert.equal(large.headers.get('content-type'), 'image/webp');
  const meta = await sharp(Buffer.from(await large.arrayBuffer())).metadata();
  assert.equal(meta.width, 1600, 'never enlarged');
  assert.ok(meta.hasAlpha, 'transparency kept');
  assert.equal((await sharp(Buffer.from(await (await fetch(base + url + '?s=s')).arrayBuffer())).metadata()).width, 800);
  assert.equal((await sharp(Buffer.from(await (await fetch(base + url + '?s=m')).arrayBuffer())).metadata()).width, 1200);
});

test('rejects frames that are not images', async () => {
  const fd = new FormData();
  fd.append('files', new Blob(['x']), 'a.txt');
  assert.equal((await call('POST', `/api/products/${pid}/spins/${spinId}/frames`, fd)).status, 400);
  const bad = new FormData();
  bad.append('files', new Blob(['not a png']), 'b.png');
  const r = await call('POST', `/api/products/${pid}/spins/${spinId}/frames`, bad);
  assert.equal(r.status, 400);
  assert.match(r.json.error, /b\.png/);
  assert.equal((await call('GET', `/api/products/${pid}`)).json.assets.length, 3, 'nothing half-saved');
});

test('replace swaps a set\'s images and deletes the old files; delete removes the set', async () => {
  const p = (await call('GET', `/api/products/${pid}`)).json;
  const sp = (await call('POST', `/api/products/${pid}/spins`, { name: 'Ash' })).json.spin;
  const add = async (q) => { const fd = new FormData(); fd.append('files', new Blob([await frame(90)]), 'ASH1.png'); return call('POST', `/api/products/${pid}/spins/${sp.id}/frames${q}`, fd); };
  const first = (await add('')).json;
  const oldUrl = first.assets.find((a) => a.id === first.config.spins.find((s) => s.id === sp.id).frames[0]).url;
  const r = (await add('?replace=1')).json;
  assert.equal(r.config.spins.find((s) => s.id === sp.id).frames.length, 1);
  assert.equal((await fetch(base + oldUrl)).status, 404);
  const d = await call('DELETE', `/api/products/${pid}/spins/${sp.id}`);
  assert.deepEqual(d.json.config.spins.map((s) => s.name), ['Moss']);
  assert.equal(d.json.assets.length, p.assets.length);
});

test('saving keeps only the product\'s own frames in a set', async () => {
  const p = (await call('GET', `/api/products/${pid}`)).json;
  p.config.spins[0].frames.push('someone-elses');
  const r = await call('PUT', `/api/products/${pid}`, { name: p.name, config: p.config });
  assert.equal(r.json.config.spins[0].frames.length, 3);
});

test('which image set shows: every condition must match, most conditions wins, none = fallback', () => {
  const s = (id, match) => ({ id, match, frames: ['x'] });
  const spins = [s('any', {}), s('moss', { col: 'moss' }), s('moss96', { col: 'moss', size: '96' }), { id: 'empty', match: { col: 'ash' }, frames: [] }];
  assert.equal(spinFor(spins, { col: 'moss', size: '86' }).id, 'moss');
  assert.equal(spinFor(spins, { col: 'moss', size: '96' }).id, 'moss96');
  assert.equal(spinFor(spins, { col: 'ash' }).id, 'any', 'a set with no images is skipped');
  assert.equal(spinFor(spins.slice(1), { col: 'oat' }), null);
});

test('import variants from Shopify storefront URL builds options and maps every variant', async () => {
  const r = await call('POST', `/api/products/${pid}/import-variants`, { shopDomain: shopBase, handle: 'oslo-sofa' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const c = r.json.config;
  assert.deepEqual(c.options.map((o) => o.name), ['Fabric', 'Colour', 'Size', 'Construction']);
  assert.equal(c.variants.length, 108);
  assert.ok(c.variants.every((v) => Object.keys(v.selections).length === 4), 'all variants fully mapped');
  assert.equal(c.shopify.handle, 'oslo-sofa');
  const missing = await call('POST', `/api/products/${pid}/import-variants`, { shopDomain: shopBase, handle: 'missing' });
  assert.equal(missing.status, 400);
});

test('re-import keeps existing options, image set conditions and manual mappings', async () => {
  const p = (await call('GET', `/api/products/${pid}`)).json;
  const fabric = p.config.options.find((o) => o.name === 'Fabric');
  p.config.spins[0].match = { [fabric.id]: fabric.values[0].id };
  fabric.values[1].aliases = ['Velvet Luxe'];
  const v0 = p.config.variants[0];
  v0.selections[fabric.id] = fabric.values[1].id; v0.manual = true;
  assert.equal((await call('PUT', `/api/products/${pid}`, { name: p.name, config: p.config })).status, 200);
  const r = await call('POST', `/api/products/${pid}/import-variants`, { shopDomain: shopBase, handle: 'oslo-sofa' });
  const c = r.json.config;
  assert.equal(c.options.length, 4, 'no duplicated options');
  assert.equal(c.options[0].values.length, 3, 'no duplicated values');
  assert.deepEqual(c.spins[0].match, { [fabric.id]: fabric.values[0].id }, 'image set conditions kept');
  assert.deepEqual(c.options[0].values[1].aliases, ['Velvet Luxe'], 'aliases kept');
  assert.equal(c.variants[0].selections[fabric.id], fabric.values[1].id, 'manual mapping kept');
});

test('import from pasted product JSON (/products/handle.json shape)', async () => {
  const p2 = (await call('POST', '/api/products', { name: 'Armchair' })).json;
  const raw = { product: { title: 'Armchair', handle: 'armchair', options: [{ name: 'Colour' }],
    variants: [{ id: 1, title: 'Red', option1: 'Red' }, { id: 2, title: 'Blue', option1: 'Blue' }] } };
  const r = await call('POST', `/api/products/${p2.id}/import-variants`, { productJson: JSON.stringify(raw) });
  assert.equal(r.status, 200);
  assert.equal(r.json.config.variants.length, 2);
  assert.equal(r.json.config.options[0].values.length, 2);
});

test('same Shopify handle cannot be used twice', async () => {
  const p3 = (await call('POST', '/api/products', { name: 'Dupe' })).json;
  const r = await call('PUT', `/api/products/${p3.id}`, { name: 'Dupe', config: { shopify: { handle: 'oslo-sofa' }, options: [], variants: [] } });
  assert.equal(r.status, 409);
});

test('public endpoints: lookup by handle, config, embed page, embed.js', async () => {
  const look = await call('GET', '/api/public/lookup?handle=Oslo-Sofa', undefined, { auth: false });
  assert.equal(look.json.id, pid);
  assert.equal(look.headers.get('access-control-allow-origin'), '*');
  assert.equal((await call('GET', '/api/public/lookup?handle=nope', undefined, { auth: false })).status, 404);

  const pub = await call('GET', `/api/public/products/${pid}`, undefined, { auth: false });
  assert.equal(pub.status, 200);
  assert.ok(pub.json.spins[0].frames[0].startsWith('/files/'));
  assert.equal(pub.json.spins[0].frames.length, 3);
  assert.equal(pub.json.variants[0].options, undefined, 'public payload is trimmed');
  assert.equal(pub.json.assets, undefined);

  const page = await fetch(`${base}/embed/${pid}`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors https:\/\/shop\.example\.com https:\/\/admin\.shopify\.com/);
  assert.ok(html.includes(`"id":"${pid}"`));
  assert.ok(!html.includes('__CONFIG__'));

  const js = await fetch(`${base}/embed.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  assert.equal((await fetch(`${base}/shared/spins.js`)).status, 200, 'viewer can load the shared matching rule');
});

test('product names cannot inject script into the embed page', async () => {
  const p = (await call('POST', '/api/products', { name: '</script><script>alert(1)</script>' })).json;
  const html = await (await fetch(`${base}/embed/${p.id}`)).text();
  assert.ok(!html.includes('<script>alert(1)'));
});

test('delete product removes files', async () => {
  const p = (await call('GET', `/api/products/${pid}`)).json;
  const url = p.assets[0].url;
  assert.equal((await call('DELETE', `/api/products/${pid}`)).status, 200);
  assert.equal((await fetch(base + url)).status, 404);
  assert.equal((await call('GET', '/api/public/lookup?handle=oslo-sofa', undefined, { auth: false })).status, 404);
});

test('duplicate copies options and settings but not the 360° images; clears handle + variants', async () => {
  const p = (await call('POST', '/api/products', { name: 'Orig' })).json;
  const sp = (await call('POST', `/api/products/${p.id}/spins`, { name: 'Moss' })).json.spin;
  const fd = new FormData();
  fd.append('files', new Blob([await frame(10)]), 'MOSS1.png');
  const up = (await call('POST', `/api/products/${p.id}/spins/${sp.id}/frames`, fd)).json;
  const cfg = { ...up.config, viewer: { ...up.config.viewer, background: '#f4f1ea' }, shopify: { handle: 'orig-sofa' },
    options: [{ id: 'f', name: 'Fabric', values: [{ id: 'l', name: 'Linen', aliases: [] }] }], variants: [{ id: '1', selections: { f: 'l' } }] };
  await call('PUT', `/api/products/${p.id}`, { name: 'Orig', config: cfg });
  const d = await call('POST', `/api/products/${p.id}/duplicate`, { name: 'Copy' });
  assert.equal(d.status, 201);
  const copy = (await call('GET', `/api/products/${d.json.id}`)).json;
  assert.equal(copy.name, 'Copy');
  assert.equal(copy.assets.length, 0);
  assert.equal(copy.config.spins.length, 0);
  assert.equal(copy.config.options[0].values[0].name, 'Linen');
  assert.equal(copy.config.viewer.background, '#f4f1ea');
  assert.equal(copy.config.shopify.handle, '');
  assert.equal(copy.config.variants.length, 0);
});

test('saving rejects the same Shopify variant ID on two rows', async () => {
  const p = (await call('POST', '/api/products', { name: 'Dupe ids' })).json;
  const r = await call('PUT', `/api/products/${p.id}`, { name: 'x', config: { options: [], variants: [{ id: '5', selections: {} }, { id: '5', selections: {} }, { id: '', selections: {} }, { id: '', selections: {} }] } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /5/);
});

// ---------- Shopify sync ----------
const TAGS = ['collection:Elevate', 'fabric:Recycled Velvet', 'size:96"', 'construction:Natural'];
const velvetJs = (handle, colors) => ({ title: 'Elevate in Velvet', handle, tags: TAGS,
  options: [{ name: 'Color', values: colors }], variants: colors.map((c, i) => ({ id: 900 + i, title: c, options: [c] })) });

async function makeTemplate() {
  const t = (await call('POST', '/api/products', { name: 'Elevate template' })).json;
  const config = { ...t.config, options: [
    { id: 'fab', name: 'Fabric', values: [{ id: 'hemp', name: 'Hemp Blend', aliases: [] }, { id: 'vel', name: 'Recycled Velvet', aliases: [] }] },
    { id: 'sz', name: 'Size & Construction', values: [{ id: 's86', name: '86" - Standard', aliases: [] }, { id: 's96n', name: '96" - Natural', aliases: [] }] },
    { id: 'col', name: 'Color', values: [{ id: 'moss', name: 'Moss', aliases: [] }] }] };
  assert.equal((await call('PUT', `/api/products/${t.id}`, { name: t.name, config })).status, 200);
  return t.id;
}

test('import fixes options missing from Shopify using the product tags', async () => {
  const tid = await makeTemplate();
  const r = await call('POST', `/api/products/${tid}/import-variants`, { productJson: { product: { ...velvetJs('velvet-pasted', ['Moss']), tags: TAGS.join(', ') } } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const c = r.json.config;
  assert.deepEqual(c.shopify.fixed, { fab: 'vel', sz: 's96n' });
  assert.deepEqual(c.variants[0].selections, { fab: 'vel', sz: 's96n', col: 'moss' });
  assert.equal(c.defaults.fab, 'vel');
});

test('sync by handle creates from template, then updates in place', async () => {
  const tid = await makeTemplate();
  const before = (await call('GET', '/api/products')).json.length;
  const settings = { shopDomain: shopBase, handles: `${shopBase}/products/velvet-a`, templateId: tid };
  const dry = await call('POST', '/api/shopify/sync', { settings, dryRun: true });
  assert.equal(dry.json.results[0].action, 'created');
  assert.equal((await call('GET', '/api/products')).json.length, before, 'dry run changes nothing');
  const r = await call('POST', '/api/shopify/sync', { settings });
  const res0 = r.json.results[0];
  assert.equal(res0.action, 'created', JSON.stringify(r.json));
  assert.deepEqual(res0.fixed, ['Fabric: Recycled Velvet', 'Size & Construction: 96" - Natural']);
  assert.deepEqual(res0.unfilled, ['Moss', 'Ash'], 'new products need their own renders');
  const p = (await call('GET', `/api/products/${res0.id}`)).json;
  assert.equal(p.config.variants.length, 2);
  assert.ok(p.config.variants.every((v) => Object.keys(v.selections).length >= 2));
  assert.equal((await call('GET', '/api/public/lookup?handle=velvet-a', undefined, { auth: false })).status, 404, 'no images yet: the store keeps its gallery');
  const again = await call('POST', '/api/shopify/sync', { settings });
  assert.equal(again.json.results[0].action, 'updated');
  assert.equal(again.json.results[0].id, res0.id);
  assert.equal((await call('GET', '/api/products')).json.length, before + 1, 'no duplicate on re-sync');
});

test('sync with Admin API: client-credentials token, search query, paginated variants', async () => {
  const colors = Array.from({ length: 260 }, (_, i) => `C${i}`);
  let tokenCalls = 0;
  const admin = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/admin/oauth/access_token') { tokenCalls++; return res.end(JSON.stringify({ access_token: 'tok', expires_in: 86399 })); }
    if (req.headers['x-shopify-access-token'] !== 'tok') { res.statusCode = 401; return res.end('{}'); }
    const { query, variables } = JSON.parse(body);
    if (query.includes('shop {')) return res.end(JSON.stringify({ data: { shop: { name: 'Mock' } } }));
    if (query.includes('products(')) return res.end(JSON.stringify({ data: { products: { pageInfo: { hasNextPage: false }, nodes: [{ handle: 'velvet-admin' }] } } }));
    const start = variables.after ? 250 : 0, end = Math.min(start + 250, colors.length);
    res.end(JSON.stringify({ data: { productByIdentifier: { title: 'Velvet (admin)', handle: 'velvet-admin', status: 'DRAFT', tags: TAGS, options: [{ name: 'Color' }],
      variants: { pageInfo: { hasNextPage: end < colors.length, endCursor: 'p2' },
        nodes: colors.slice(start, end).map((c, i) => ({ id: `gid://shopify/ProductVariant/${7000 + start + i}`, title: c, selectedOptions: [{ name: 'Color', value: c }] })) } } } }));
  }).listen(0);
  const adminBase = `http://127.0.0.1:${admin.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sofa3d-admin-'));
  const { app } = createApp({ DATA_DIR: dir, ADMIN_PASSWORD: 'secret', SHOPIFY_SHOP: adminBase, SHOPIFY_CLIENT_ID: 'id', SHOPIFY_CLIENT_SECRET: 'sec' });
  const srv = app.listen(0);
  const b = `http://127.0.0.1:${srv.address().port}`;
  try {
    const login = await fetch(b + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'secret' }) });
    const ck = login.headers.get('set-cookie').split(';')[0];
    const j = (m, u, body) => fetch(b + u, { method: m, headers: { cookie: ck, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then((r) => r.json());
    const st = await j('GET', '/api/shopify/status');
    assert.equal(st.connected, true); assert.equal(st.mode, 'client'); assert.equal(st.shopName, 'Mock');
    const t = await j('POST', '/api/products', { name: 'T' });
    const r = await j('POST', '/api/shopify/sync', { settings: { query: 'tag:"group:the-elevate-sofa"', templateId: t.id } });
    assert.equal(r.results[0].action, 'created', JSON.stringify(r));
    assert.equal(r.results[0].variants, 260, 'all variants beyond the first page');
    assert.equal(tokenCalls, 1, 'token cached');
  } finally { srv.close(); admin.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Connect store: authorization-code install saves an offline token', async () => {
  const crypto = await import('node:crypto');
  const shopSrv = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/admin/oauth/access_token') {
      if (body.startsWith('grant_type=')) { res.statusCode = 400; return res.end('{"error":"shop_not_permitted"}'); } // client credentials, cross-org
      const b = JSON.parse(body);
      if (b.code !== 'good' || b.client_secret !== 'sec') { res.statusCode = 400; return res.end('{"error":"invalid_request"}'); }
      return res.end(JSON.stringify({ access_token: 'offline', scope: 'read_products' }));
    }
    if (req.headers['x-shopify-access-token'] !== 'offline') { res.statusCode = 401; return res.end('{}'); }
    res.end(JSON.stringify({ data: { shop: { name: 'Mock' } } }));
  }).listen(0);
  const shopUrl = `http://127.0.0.1:${shopSrv.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sofa3d-oauth-'));
  const { app } = createApp({ DATA_DIR: dir, ADMIN_PASSWORD: 'secret', SHOPIFY_SHOP: shopUrl, SHOPIFY_CLIENT_ID: 'id', SHOPIFY_CLIENT_SECRET: 'sec' });
  const srv = app.listen(0);
  const b = `http://127.0.0.1:${srv.address().port}`;
  const sign = (q) => crypto.createHmac('sha256', 'sec').update(Object.keys(q).sort().map((k) => `${k}=${q[k]}`).join('&')).digest('hex');
  try {
    const login = await fetch(b + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'secret' }) });
    const session = login.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(b + '/api/shopify/install', { redirect: 'manual' })).status, 401, 'install needs admin login');
    const inst = await fetch(b + '/api/shopify/install', { redirect: 'manual', headers: { cookie: session } });
    const loc = new URL(inst.headers.get('location'));
    assert.equal(loc.pathname, '/admin/oauth/authorize');
    assert.equal(loc.searchParams.get('scope'), 'read_products');
    assert.equal(loc.searchParams.get('redirect_uri'), `${b}/api/shopify/callback`);
    const state = loc.searchParams.get('state');
    const cookie = `${session}; ${inst.headers.get('set-cookie').split(';')[0]}`;
    const cb = (q, ck = cookie) => fetch(`${b}/api/shopify/callback?${new URLSearchParams(q)}`, { redirect: 'manual', headers: { cookie: ck } });
    const base = { code: 'good', shop: shopUrl.replace('http://', ''), state, timestamp: '1' };
    assert.equal((await cb({ ...base, hmac: 'bad' })).status, 400, 'bad signature rejected');
    assert.equal((await cb({ ...base, state: 'x', hmac: sign({ ...base, state: 'x' }) })).status, 400, 'wrong state rejected');
    const evil = { ...base, shop: 'evil.myshopify.com' };
    assert.equal((await cb({ ...evil, hmac: sign(evil) })).status, 400, 'other shop rejected');
    const ok = await cb({ ...base, hmac: sign(base) });
    assert.equal(ok.status, 302, await ok.text());
    assert.equal(ok.headers.get('location'), '/admin/#/shopify');
    const st = await fetch(b + '/api/shopify/status', { headers: { cookie: session } }).then((r) => r.json());
    assert.equal(st.mode, 'oauth'); assert.equal(st.connected, true); assert.ok(!JSON.stringify(st).includes('offline'), 'token never sent to the browser');
    await fetch(b + '/api/shopify/token', { method: 'DELETE', headers: { cookie: session } });
    const after = await fetch(b + '/api/shopify/status', { headers: { cookie: session } }).then((r) => r.json());
    assert.equal(after.mode, 'client'); assert.equal(after.connected, false);
    assert.match(after.error, /shop_not_permitted/, "Shopify's reason is shown");
  } finally { srv.close(); shopSrv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fill variant IDs onto generated combination rows, and prune rows not sold', async () => {
  const tid = await makeTemplate();
  const p = (await call('GET', `/api/products/${tid}`)).json;
  const c = p.config;
  // rows as "Generate all combinations" makes them: every fabric × size × colour, no IDs
  c.options.find((o) => o.id === 'col').values.push({ id: 'ash', name: 'Ash', aliases: [] });
  c.variants = [];
  for (const f of ['hemp', 'vel']) for (const z of ['s86', 's96n']) for (const k of ['moss', 'ash']) c.variants.push({ id: '', title: `${f}/${z}/${k}`, options: [], selections: { fab: f, sz: z, col: k }, manual: true });
  c.shopify = { shopDomain: shopBase, handle: 'velvet-fill' };
  assert.equal((await call('PUT', `/api/products/${tid}`, { name: p.name, config: c })).status, 200);
  const r = await call('POST', `/api/products/${tid}/fill-variant-ids`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.filled, 2, 'Velvet · 96" Natural · Moss/Ash exist in Shopify');
  assert.equal(r.json.stillMissing, 6);
  const row = r.json.config.variants.find((v) => v.selections.fab === 'vel' && v.selections.sz === 's96n' && v.selections.col === 'ash');
  assert.equal(row.id, '901'); assert.equal(row.title, 'Ash');
  const pr = await call('POST', `/api/products/${tid}/fill-variant-ids`, { prune: true });
  assert.equal(pr.json.removed, 6);
  assert.deepEqual(pr.json.config.variants.map((v) => v.id).sort(), ['900', '901']);
});
