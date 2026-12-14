// Creates a demo product through the HTTP API and uploads a folder of 360° renders to it.
// usage: node scripts/seed-demo.js [baseUrl] [password] [rendersDir]
//   rendersDir: one image per angle, e.g. MOSS0001.png … MOSS0024.png (shown for Colour: Moss)
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] || process.env.BASE_URL || 'http://localhost:3000';
const PASSWORD = process.argv[3] || process.env.ADMIN_PASSWORD || 'admin';
const RENDERS = process.argv[4] || process.env.RENDERS_DIR;

let cookie = '';
async function api(method, url, body) {
  const opts = { method, headers: { cookie } };
  if (body instanceof FormData) opts.body = body;
  else if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch(BASE + url, opts);
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${url}: ${json.error}`);
  return json;
}

export const DEMO_OPTIONS = {
  Fabric: ['Linen', 'Velvet', 'Boucle'],
  Colour: ['Oat', 'Sage', 'Charcoal', 'Terracotta'],
  Size: ['2 Seater', '3 Seater', '4 Seater'],
  Construction: ['Standard', 'Chaise Left', 'Chaise Right'],
};
export function fakeShopifyProduct(handle = 'oslo-sofa', options = DEMO_OPTIONS, title = 'Oslo Sofa') {
  const names = Object.keys(options);
  const variants = [];
  let n = 0;
  const rec = (i, acc) => {
    if (i === names.length) { variants.push({ id: 46000000000000 + n++, title: acc.join(' / '), options: acc }); return; }
    for (const v of options[names[i]]) rec(i + 1, [...acc, v]);
  };
  rec(0, []);
  return { title, handle, options: names.map((name, i) => ({ name, position: i + 1, values: options[name] })), variants };
}

export async function seed() {
  if (!RENDERS || !fs.existsSync(RENDERS)) throw new Error('Pass a folder of renders: node scripts/seed-demo.js <baseUrl> <password> <rendersDir>');
  const files = fs.readdirSync(RENDERS).filter((f) => /\.(png|webp|jpe?g)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  await api('POST', '/api/login', { password: PASSWORD });
  const p = await api('POST', '/api/products', { name: 'Elevate Sofa (demo)' });
  const imp = await api('POST', `/api/products/${p.id}/import-variants`, {
    productJson: fakeShopifyProduct('elevate-demo', { Fabric: ['Recycled Velvet'], Colour: ['Moss', 'Ash'] }, 'Elevate Sofa'),
  });
  const colour = imp.config.options.find((o) => o.name === 'Colour');
  const moss = colour.values.find((v) => v.name === 'Moss');
  const { spin } = await api('POST', `/api/products/${p.id}/spins`, { name: 'Moss Recycled Velvet', match: { [colour.id]: moss.id } });
  for (let i = 0; i < files.length; i += 4) {
    const fd = new FormData();
    for (const f of files.slice(i, i + 4)) fd.append('files', new Blob([fs.readFileSync(path.join(RENDERS, f))]), f);
    await api('POST', `/api/products/${p.id}/spins/${spin.id}/frames`, fd);
    process.stdout.write(`\rUploaded ${Math.min(files.length, i + 4)} / ${files.length}`);
  }
  process.stdout.write('\n');
  return { id: p.id, imported: imp.imported, frames: files.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const r = await seed();
  console.log(`Demo product ${r.id}: ${r.imported.variants} variants, ${r.frames} angles for Moss (Ash has none yet)`);
  console.log(`Admin:  ${BASE}/admin/#/p/${r.id}`);
  console.log(`Viewer: ${BASE}/embed/${r.id}?ui=1`);
  console.log(`Mock Shopify page: ${BASE}/demo/?product=${r.id}`);
}
