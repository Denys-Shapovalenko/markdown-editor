// The frame has an opaque origin and no host bridge or network access.
window.addEventListener('message', async event => {
  if (event.source !== parent || event.data?.type !== 'renderMermaid') return;
  const { id, source, theme } = event.data;
  if (typeof id !== 'string' || typeof source !== 'string' || source.length > 50000) return;
  const target = document.querySelector('#render-target');
  try {
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
      maxTextSize: 50000, maxEdges: 300, htmlLabels: false, theme: theme === 'dark' ? 'dark' : 'default', fontFamily: 'Arial, sans-serif', themeCSS: '',
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'htmlLabels', 'theme', 'themeVariables', 'fontFamily', 'themeCSS', 'dompurifyConfig'],
      flowchart: { htmlLabels: false }
    });
    const { svg } = await mermaid.render('diagram-' + id, source, target);
    const rendered = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
    // Keep output self-contained and non-interactive, including when opened as an image.
    for (const node of rendered.querySelectorAll('script,foreignObject,iframe,object,embed,link')) node.remove();
    for (const link of rendered.querySelectorAll('a')) {
      const group = rendered.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g');
      for (const attribute of [...link.attributes]) if (attribute.localName !== 'href') group.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
      group.append(...link.childNodes); link.replaceWith(group);
    }
    const localPaint = text => text.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (value, quote, target) => target.trim().startsWith('#') ? value : 'none').replace(/@import[^;]+;?/gi, '');
    for (const node of [rendered, ...rendered.querySelectorAll('*')]) {
      for (const attribute of [...node.attributes]) {
        if (/^on/i.test(attribute.name) || (attribute.localName === 'href' && !attribute.value.startsWith('#'))) node.removeAttributeNode(attribute);
        else if (/url\(/i.test(attribute.value)) attribute.value = localPaint(attribute.value);
      }
      if (node.localName === 'style') node.textContent = localPaint(node.textContent);
    }
    const box = rendered.viewBox.baseVal;
    if (box.width > 0 && box.height > 0) { rendered.setAttribute('width', String(box.width)); rendered.setAttribute('height', String(box.height)); }
    parent.postMessage({ type: 'mermaidResult', id, svg: new XMLSerializer().serializeToString(rendered) }, '*');
  } catch {
    parent.postMessage({ type: 'mermaidResult', id, error: true }, '*');
  } finally { target.replaceChildren(); }
});
parent.postMessage({ type: 'mermaidReady' }, '*');
