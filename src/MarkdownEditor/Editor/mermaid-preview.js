import { t } from './i18n.js';
import { mermaidSource } from './mermaid-source.js';

export function installMermaid({ editor, model }) {
  let frame = null, ready = null, pending = null, sequence = 0, queue = Promise.resolve(), cacheBytes = 0;
  const cache = new Map();
  const views = new WeakMap();
  function resetFrame() { frame?.remove(); frame = null; ready = null; }
  function ensureFrame() {
    if (ready) return ready;
    ready = new Promise((resolve, reject) => {
      frame = document.createElement('iframe'); frame.id = 'mermaid-renderer'; frame.sandbox = 'allow-scripts'; frame.src = 'mermaid-frame.html';
      frame.tabIndex = -1; frame.setAttribute('aria-hidden', 'true'); frame.title = t('Mermaid renderer');
      const timer = setTimeout(() => { resetFrame(); reject(new Error('Renderer unavailable')); }, 10000);
      frame._ready = () => { clearTimeout(timer); resolve(); };
      document.body.append(frame);
    });
    return ready;
  }
  window.addEventListener('message', event => {
    if (!frame || event.source !== frame.contentWindow) return;
    if (event.data?.type === 'mermaidReady') { frame._ready?.(); return; }
    if (event.data?.type === 'mermaidResult' && pending?.id === event.data.id) pending.resolve(event.data);
  });
  async function request(source, theme) {
    await ensureFrame();
    const id = String(++sequence);
    return new Promise(resolve => {
      const timer = setTimeout(() => { pending = null; resetFrame(); resolve({ error: true }); }, 7000);
      pending = { id, resolve(value) { clearTimeout(timer); pending = null; resolve(value); } };
      frame.contentWindow.postMessage({ type: 'renderMermaid', id, source, theme }, '*');
    });
  }
  function render(source, theme, current = () => true) {
    if (source.length > 50000) return Promise.resolve(null);
    const key = theme + '\0' + source;
    if (cache.has(key)) { const entry = cache.get(key); if (!entry.done) entry.clients.add(current); cache.delete(key); cache.set(key, entry); return entry.promise; }
    const entry = { bytes: source.length * 2, promise: null, clients: new Set([current]), done: false };
    entry.promise = queue.then(async () => {
      if (![...entry.clients].some(client => client())) { if (cache.get(key) === entry) { cache.delete(key); cacheBytes -= entry.bytes; } return null; }
      try {
        const result = await request(source, theme);
        if (result.error || typeof result.svg !== 'string' || result.svg.length > 2 * 1024 * 1024) return null;
        // SVG is displayed only as an image. Never insert renderer markup into the host DOM.
        const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(result.svg);
        entry.bytes += url.length * 2; if (cache.get(key) === entry) cacheBytes += url.length * 2;
        trim(); return url;
      } catch { return null; }
    }).finally(() => { entry.clients.clear(); entry.done = true; });
    queue = entry.promise.then(() => {}); cache.set(key, entry); cacheBytes += entry.bytes; trim(); return entry.promise;
  }
  function trim() {
    while (cache.size > 32 || (cacheBytes > 8 * 1024 * 1024 && cache.size > 1)) { const key = cache.keys().next().value; cacheBytes -= cache.get(key).bytes; cache.delete(key); }
  }
  function update() {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'default';
    let count = 0;
    for (const block of [...editor.children].filter(block => block.classList.contains('opaque'))) {
      const raw = model.records.get(block.dataset.sourceId)?.raw; const source = raw == null ? null : mermaidSource(raw);
      if (source === null) continue;
      const key = theme + '\0' + raw;
      if (views.get(block) === key && block.querySelector(':scope > [data-mermaid-preview]')) { count++; continue; }
      views.set(block, key); block.querySelector(':scope > [data-mermaid-preview]')?.remove();
      const preview = document.createElement('div'); preview.dataset.mermaidPreview = ''; preview.contentEditable = 'false'; preview.setAttribute('role', 'group'); preview.setAttribute('aria-label', t('Read-only Mermaid diagram'));
      const status = document.createElement('small'); status.setAttribute('role', 'status'); status.textContent = t('Rendering Mermaid diagram…'); preview.append(status); block.append(preview);
      const task = ++count > 40 ? Promise.resolve(null) : render(source, theme, () => block.isConnected && views.get(block) === key);
      task.then(url => {
        if (!block.isConnected || views.get(block) !== key || !preview.isConnected) return;
        preview.replaceChildren();
        if (url) { const image = document.createElement('img'); image.src = url; image.alt = t('Read-only Mermaid diagram'); image.draggable = false; preview.append(image); }
        else { const error = document.createElement('small'); error.textContent = t('Diagram preview unavailable. The original Mermaid source is preserved.'); const code = document.createElement('pre'); code.textContent = raw; preview.append(error, code); }
      });
    }
  }
  const observer = new MutationObserver(update); observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return {
    update,
    async exportImage(raw) { const source = mermaidSource(raw); return source === null ? null : render(source, 'default'); }
  };
}
