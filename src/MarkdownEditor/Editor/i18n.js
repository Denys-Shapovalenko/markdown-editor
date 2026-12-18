import ukrainian from './translations.js';

let language = selectLanguage(globalThis.__markdownEditorLanguage ?? 'en');
export function selectLanguage(windowsUiLanguage) {
  return /^(uk|ru)(?:-|$)/i.test(String(windowsUiLanguage ?? '')) ? 'uk' : 'en';
}
export function initializeLocalization(windowsUiLanguage) {
  language = selectLanguage(windowsUiLanguage);
  if (typeof document !== 'undefined') document.documentElement.lang = language;
  return language;
}
export function currentLanguage() { return language; }
export function t(english, ...arguments_) {
  const shortcut = english.match(/^(.*?)( \((?:Ctrl|Alt|Shift)\+.*\))$/);
  const text = language === 'uk' ? (ukrainian[english] ?? (shortcut ? t(shortcut[1]) + shortcut[2] : english)) : english;
  return text.replace(/\{(\d+)\}/g, (placeholder, index) => index < arguments_.length ? String(arguments_[index]) : placeholder);
}
export function translateElement(root) {
  const document = root.ownerDocument ?? root;
  const walker = document.createTreeWalker(root, 1 | 4);
  const nodes = [root];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (node.nodeType === 3 && !node.parentElement?.closest('script,style,#editor,#source-editor,#print-document')) {
      const key = node.data.trim();
      if (key) node.data = node.data.replace(key, () => t(key));
    } else if (node.nodeType === 1) {
      for (const attribute of ['title', 'aria-label', 'placeholder']) {
        if (node.hasAttribute(attribute)) node.setAttribute(attribute, t(node.getAttribute(attribute)));
      }
    }
  }
}
export function translateHtml(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  translateElement(template.content);
  return template.innerHTML;
}
