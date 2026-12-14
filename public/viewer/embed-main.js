// Runs inside the iframe. Talks to the parent page (Shopify) via postMessage.
//
// Parent -> iframe:
//   { type: 'sofa3d:setVariant', variantId: '123', extraOptions?: {Construction:'Chaise Left'} }
//   { type: 'sofa3d:setOptions', options: { Fabric: 'Linen', Colour: 'Grey' } }
//   { type: 'sofa3d:resetCamera' }            back to the whole product (zoom 1)
// Iframe -> parent:
//   { type: 'sofa3d:ready', productId }
//   { type: 'sofa3d:state', state }          after every change
//   { type: 'sofa3d:unmatched', variantId|options }
import { SpinViewer } from './spin.js';

const config = window.__SOFA3D_CONFIG__;
const qs = new URLSearchParams(location.search);
const showUi = qs.get('ui') === '1';
const parentWin = window.parent !== window ? window.parent : null;
const post = (msg) => parentWin && parentWin.postMessage({ ...msg, productId: config.id }, '*');

const statusEl = document.getElementById('status');
const statusText = document.getElementById('status-text');
const progress = document.getElementById('progress');
function onStatus(s, msg) {
  if (s === 'loading') { statusEl.className = ''; statusText.textContent = viewer?.spin ? 'Updating…' : 'Loading 360° view…'; }
  else if (s === 'ready') statusEl.className = 'hidden';
  else if (s === 'error') { statusEl.className = 'error'; statusText.textContent = msg || 'Could not load the 360° view'; }
}
function onProgress(done, total) {
  progress.style.width = (done / total) * 100 + '%';
  progress.style.opacity = done < total ? '.5' : '0';
}

const hint = document.getElementById('hint');
const hideHint = () => (hint.style.opacity = 0);
setTimeout(hideHint, 5000);

let viewer;
viewer = new SpinViewer(document.getElementById('stage'), config, {
  background: qs.get('bg') ? (qs.get('bg') === 'transparent' ? 'transparent' : '#' + qs.get('bg').replace(/^#/, '')) : undefined,
  autoRotate: qs.has('autorotate') ? qs.get('autorotate') === '1' : undefined,
  onStatus,
  onProgress,
  onInteract: hideHint,
  onChange: (state) => { renderUi(); post({ type: 'sofa3d:state', state }); },
});
window.__sofa3d = viewer; // handy for debugging / automated tests

const initialVariant = qs.get('variant');
if (!(initialVariant && viewer.setVariant(initialVariant))) viewer.apply();

window.addEventListener('message', (e) => {
  const d = e.data;
  if (!d || typeof d !== 'object' || typeof d.type !== 'string' || !d.type.startsWith('sofa3d:')) return;
  if (d.type === 'sofa3d:setVariant') {
    const ok = viewer.setVariant(d.variantId);
    if (!ok) {
      if (d.fallbackOptions) {
        const miss = viewer.setOptions(d.fallbackOptions);
        if (miss.length) post({ type: 'sofa3d:unmatched', options: miss });
      } else post({ type: 'sofa3d:unmatched', variantId: d.variantId });
    }
    if (d.extraOptions && Object.keys(d.extraOptions).length) viewer.setOptions(d.extraOptions);
  } else if (d.type === 'sofa3d:setOptions') {
    const miss = viewer.setOptions(d.options || {});
    if (miss.length) post({ type: 'sofa3d:unmatched', options: miss });
  } else if (d.type === 'sofa3d:resetCamera') viewer.resetView();
});

document.getElementById('btn-zoom-in').onclick = () => viewer.zoom(0.7);
document.getElementById('btn-zoom-out').onclick = () => viewer.zoom(1 / 0.7);
document.getElementById('btn-reset').onclick = () => viewer.resetView();
document.getElementById('btn-full').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
};

// Optional built-in option picker (?ui=1) – used for previews / non-Shopify pages
function renderUi() {
  if (!showUi) return;
  document.body.classList.add('with-ui');
  const ui = document.getElementById('ui');
  ui.innerHTML = '';
  for (const opt of config.options || []) {
    if (!opt.values?.length) continue;
    const wrap = document.createElement('div');
    wrap.className = 'opt';
    const name = document.createElement('div');
    name.className = 'opt-name';
    name.textContent = opt.name;
    const vals = document.createElement('div');
    vals.className = 'vals';
    for (const v of opt.values) {
      const b = document.createElement('button');
      b.className = 'val' + (viewer.selections[opt.id] === v.id ? ' on' : '');
      b.textContent = v.name;
      b.onclick = () => viewer.setOptions({ [opt.id]: v.id });
      vals.append(b);
    }
    wrap.append(name, vals);
    ui.append(wrap);
  }
  document.getElementById('stage').style.bottom = ui.offsetHeight + 'px';
}

post({ type: 'sofa3d:ready' });
