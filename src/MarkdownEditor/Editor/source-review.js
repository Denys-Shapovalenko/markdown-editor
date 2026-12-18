import { tokenize } from './markdown.js';
import { t } from './i18n.js';

export function protectedSourceChanges(before, after, profile) {
  const normalize = text => text.replace(/\r\n?/g, '\n');
  const remaining = new Map();
  for (const token of tokenize(after, profile).filter(token => !token.supported && token.type !== 'space')) {
    const raw = normalize(token.originalRaw ?? token.raw);
    remaining.set(raw, (remaining.get(raw) ?? 0) + 1);
  }
  return tokenize(before, profile).filter(token => !token.supported && token.type !== 'space').filter(token => {
    const raw = normalize(token.originalRaw ?? token.raw);
    const count = remaining.get(raw) ?? 0;
    if (!count) return true;
    remaining.set(raw, count - 1); return false;
  }).length;
}

export function sourceDiff(before, after) {
  const oldLines = before.replace(/\r\n?/g, '\n').split('\n');
  const newLines = after.replace(/\r\n?/g, '\n').split('\n');
  let first = 0, suffix = 0;
  while (first < Math.min(oldLines.length, newLines.length) && oldLines[first] === newLines[first]) first++;
  while (suffix < Math.min(oldLines.length, newLines.length) - first && oldLines.at(-suffix - 1) === newLines.at(-suffix - 1)) suffix++;
  const start = Math.max(0, first - 2);
  return { before: oldLines.slice(start, oldLines.length - Math.max(0, suffix - 2)).join('\n'), after: newLines.slice(start, newLines.length - Math.max(0, suffix - 2)).join('\n') };
}

export function installSourceReview(getProfile = () => undefined) {
  const dialog = document.createElement('dialog'); dialog.id = 'source-review-dialog';
  dialog.setAttribute('aria-labelledby', 'source-review-title');
  const title = document.createElement('h2'); title.id = 'source-review-title'; title.textContent = t('Review protected source changes');
  const note = document.createElement('p'); note.textContent = t('Protected markup or link definitions will change or be removed. Review the source difference before continuing.');
  const panels = document.createElement('div'); panels.className = 'source-review-panels';
  function panel(caption) {
    const label = document.createElement('label'); label.append(document.createTextNode(t(caption)));
    const box = document.createElement('textarea'); box.readOnly = true; box.spellcheck = false; box.rows = 12; label.append(box); panels.append(label); return box;
  }
  const beforeBox = panel('Before'); const afterBox = panel('After');
  const actions = document.createElement('div'); actions.className = 'dialog-actions';
  const cancel = document.createElement('button'); cancel.textContent = t('Cancel'); cancel.dataset.review = 'cancel';
  const confirm = document.createElement('button'); confirm.textContent = t('Keep source changes'); confirm.className = 'primary'; confirm.dataset.review = 'confirm';
  actions.append(cancel, confirm); dialog.append(title, note, panels, actions); document.body.append(dialog);
  let complete = null;
  function finish(accepted) { dialog.close(); const callback = complete; complete = null; callback?.(accepted); }
  cancel.onclick = () => finish(false); confirm.onclick = () => finish(true);
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
  return async (before, after) => {
    if (!protectedSourceChanges(before, after, getProfile())) return true;
    if (complete) return false;
    const diff = sourceDiff(before, after); beforeBox.value = diff.before; afterBox.value = diff.after;
    return new Promise(resolve => { complete = resolve; dialog.showModal(); cancel.focus(); });
  };
}
