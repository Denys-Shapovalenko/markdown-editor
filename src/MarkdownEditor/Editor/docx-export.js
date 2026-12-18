// The native exporter receives document structure, never executable HTML.
export async function docxContent(root, title, language) {
  const images = new Map(); let missingImages = 0, imageBytes = 0;
  const deadline = Date.now() + 12000;
  for (const img of root.querySelectorAll('img')) {
    const source = img.getAttribute('src');
    try {
      if (!source || images.size >= 100 || Date.now() >= deadline) throw new Error('Image unavailable');
      const url = new URL(source, document.baseURI);
      if (url.protocol !== 'data:' && url.origin !== location.origin) throw new Error('External image');
      const image = new Image(); image.src = source;
      let timer;
      try { await Promise.race([image.decode(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Image timeout')), Math.min(3000, Math.max(1, deadline - Date.now()))); })]); }
      finally { clearTimeout(timer); }
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('Invalid image');
      const scale = Math.min(1, 2400 / image.naturalWidth, 2400 / image.naturalHeight);
      const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/png'); imageBytes += data.length;
      if (imageBytes > 80 * 1024 * 1024) throw new Error('Image budget');
      images.set(img, { data, width: canvas.width, height: canvas.height });
    } catch { missingImages++; }
  }
  const allowed = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'STRONG', 'B', 'EM', 'I', 'S', 'DEL', 'U', 'BR', 'UL', 'OL', 'LI', 'PRE', 'CODE', 'BLOCKQUOTE', 'HR', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'A', 'IMG', 'INPUT', 'FIGURE', 'SPAN']);
  function convert(node) {
    if (node.nodeType === 3) return { tag: 'text', text: node.data };
    if (node.nodeType !== 1) return null;
    const children = [...node.childNodes].map(convert).filter(Boolean);
    if (!allowed.has(node.tagName)) return { tag: 'span', children };
    const value = { tag: node.tagName.toLowerCase(), children };
    if (node.tagName === 'A') value.href = node.getAttribute('href') ?? '';
    if (node.tagName === 'OL') value.start = Number(node.getAttribute('start')) || 1;
    if (['TD', 'TH'].includes(node.tagName)) value.align = node.style.textAlign;
    if (/^H[1-6]$/.test(node.tagName)) value.anchor = node.id || node.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-');
    if (node.tagName === 'INPUT') value.checked = node.hasAttribute('checked');
    if (node.tagName === 'IMG') Object.assign(value, { alt: node.alt || '', source: node.dataset.src || node.getAttribute('src') || '', ...images.get(node) });
    return value;
  }
  return { title, language, blocks: [...root.childNodes].map(convert).filter(Boolean), missingImages };
}
