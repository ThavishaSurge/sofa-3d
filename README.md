# Sofa 3D configurator

A 360° product viewer for Shopify. Your 3D artist renders each look (e.g. *Elevate in Moss Recycled Velvet*) as one transparent PNG per angle. You upload those images and map each **Shopify variant ID** to its option values. Then you embed the viewer on your product page. Shoppers drag to turn the product, and when they click a variant in Shopify, the viewer switches to that variant's images at the same angle.

```
Shopify product page                         Railway (this app)
┌──────────────────────────────┐            ┌──────────────────────────────────┐
│ variant pickers  ──► embed.js│──iframe──► │ /embed/:id   360° image viewer    │
│ (input[name=id], ?variant=,  │ postMessage│ /api/public/* product config      │
│  properties[…])              │  setVariant│ /files/*     angle images (WebP)  │
└──────────────────────────────┘            │ /admin       upload & mapping UI  │
                                            │ SQLite + uploads on /data volume  │
                                            └──────────────────────────────────┘
```

## Features
- **360° image sets** (`/admin`, password protected): drop the renderer's folder of angle images (or select them). They're ordered by file name (`MOSS0001.png`, `MOSS0002.png` …) and converted to WebP at 800, 1200 and 2400 px wide. Transparency is kept. The 24 Moss velvet renders shrink from 73 MB of PNGs to 1.2 MB (phones) or 3.2 MB (desktops) per full turn.
- **Which set shows**: each set has conditions such as *Colour = Moss*. A variant shows the set whose conditions all match it; the most specific set wins, and a set with no conditions is the fallback. Set names that contain a value (e.g. "Moss Velvet") pre-select it.
- **Viewer**: drag or swipe to turn (with momentum), arrow keys, pinch, scroll or double-click to zoom, and full screen. It loads the angle on screen first and the rest around it, uses smaller files while turning, and fetches the sharp 2400 px image for the angle you stop on or zoom into. The **background colour** is added by the viewer, so the renders stay transparent and one setting changes it for every frame. You can also set the first angle shown, the drag direction and auto-rotate.
- **Variant mapping**: one row per combination with its Shopify variant ID, and a column showing which 360° set it gets. You can fill the table three ways:
  - **Import from Shopify**: enter the store domain and handle and it pulls every variant ID and option value, then auto-matches them. No token needed for published products.
  - **Generate all combinations**: then fill the IDs from Shopify or paste each one into its row.
  - **Add rows manually.**
  Aliases handle spelling differences (e.g. "Sage Green" → *Sage*). Re-importing keeps image-set conditions and any mappings you set by hand.
- **Embed**: one universal Liquid snippet that finds the product by handle, a per-product snippet, a plain iframe, a JS API, and gallery mode (a **360°** tile next to the product photos).
- **Duplicate** a product's options and viewer settings, e.g. when each size is sold as a separate Shopify product. The 360° images aren't copied, because every product has its own renders.

## Run locally
```bash
npm install
ADMIN_PASSWORD=admin npm start     # http://localhost:3000/admin
npm run seed -- http://localhost:3000 admin ./path/to/MOSS-VELVET   # demo product with a folder of renders
```
The seed script prints a link to a **mock Shopify product page** (`/demo/?product=ID`) where you can click variants and drag the 360° view.

## Deploy to Railway
1. Push this folder to a GitHub repo, then in Railway choose **New Project → Deploy from GitHub repo**. The `Dockerfile` and `railway.json` are picked up automatically.
2. **Add a volume** to the service, mounted at `/data`. The database and every uploaded image live there. Without a volume they're lost on each deploy.
3. Set these variables:
   | Variable | Value |
   |---|---|
   | `ADMIN_PASSWORD` | a strong password |
   | `SESSION_SECRET` | a random 32+ character string |
   | `FRAME_ANCESTORS` | `https://yourstore.com https://yourstore.myshopify.com https://admin.shopify.com` (or `*`) |
4. **Settings → Networking → Generate domain** (or add a custom one, e.g. `3d.yourstore.com`).
5. Open `https://<domain>/admin`.

Keep the service at **1 replica**: SQLite and the files live on a single volume.

## Put it on Shopify
See [`shopify/README.md`](shopify/README.md). In short, paste this once into the product template (e.g. a Custom Liquid block):
```liquid
<div data-sofa3d-handle="{{ product.handle }}" data-variant="{{ product.selected_or_first_available_variant.id }}" data-aspect="4/3"></div>
<script src="https://YOUR-APP.up.railway.app/embed.js" defer></script>
```

**Shopify's limits:** a product can have up to 2,048 variants but only **3 options**. For four options (Fabric, Colour, Size, Construction), see the workarounds in `shopify/README.md`.

## Render spec (for your 3D artist)
- One **transparent PNG per angle**, turning the product a full 360° in equal steps. 24 angles (15° apart) is a good balance between smoothness and render cost; 36 is smoother.
- **No background**: the viewer adds it, so the same frames work on white, cream or any theme colour. A soft contact shadow baked into the alpha channel looks good on any background.
- The **camera stays fixed** and the product turns. Use the same camera, lens, framing and lighting for every fabric and colour, so switching colour keeps the sofa in the same place.
- Number the files in turning order: `MOSS0001.png … MOSS0024.png`. Frame 1 is usually straight-on. Pick a nicer starting angle in the admin under **Viewer → First angle shown**.
- 2400 × 1800 px (4:3) is plenty. Larger renders are scaled down to 2400 px wide.
- If dragging right turns the product the wrong way, set **Viewer → Drag direction → Reversed** instead of re-rendering.

## Embed parameters & API
`/embed/:id?variant=ID&ui=1&bg=ffffff&autorotate=1` (`bg=transparent` lets the page show through)

`embed.js` element attributes: `data-sofa3d` (product id) or `data-sofa3d-handle`, `data-variant`, `data-aspect`, `data-height`, `data-ui`, `data-bg`, `data-autorotate`, `data-form` (CSS selector of the product form).

```js
Sofa3D.setVariant('46123456789012');
Sofa3D.setOptions({ Fabric: 'Boucle', Colour: 'Sage' });
document.addEventListener('sofa3d:state', (e) => console.log(e.detail.state));
```
postMessage protocol (if you embed the iframe yourself): `sofa3d:setVariant {variantId, extraOptions?}`, `sofa3d:setOptions {options}`, and `sofa3d:resetCamera` (zooms back out). The iframe replies with `sofa3d:ready`, `sofa3d:state` and `sofa3d:unmatched`.

## Tests
```bash
npm test                          # API tests (auth, image uploads, image-set matching, Shopify import, mapping rules, duplicate, XSS)
# Browser end-to-end (Python Playwright + Chrome), with the server running and a seeded demo product:
python3 -m http.server 4001 --directory public/demo &
python3 test/e2e/shopify_bridge.py <demo-product-id>
```

## Project layout
```
src/server.js          Express app: admin API, image processing, public API, iframe page, static files
src/db.js              SQLite schema
src/shopify.js         Shopify import + auto-mapping
public/shared/         which image set shows for a choice (used by server, admin and viewer)
public/viewer/         360° viewer (iframe)
public/embed.js        script your Shopify theme loads
public/admin/          admin UI (no build step)
public/demo/           mock Shopify product page for testing
shopify/               Liquid snippet + theme app extension (optional Shopify app)
scripts/               demo seeder
```
