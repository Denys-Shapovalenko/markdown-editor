import { t } from './i18n.js';
import { tokenize } from './markdown.js';
import { profiles, mkdocsOptions, featureNames, normalizeProfile, compatibilityReport } from './dialects.js';

export function installProfiles(ctx, getSource, applySource, sourceMode) {
  const { editor, model, history, showNotice } = ctx;
  let documentKey = null, lastProfile = '', complete = null, exporting = false, loadWarning = false;
  const review = document.createElement('button'); review.id = 'profile-review'; review.setAttribute('aria-haspopup', 'dialog');
  document.querySelector('footer').append(review);
  const dialog = document.createElement('dialog'); dialog.id = 'profile-dialog'; dialog.setAttribute('aria-labelledby', 'profile-title');
  const title = document.createElement('h2'); title.id = 'profile-title'; title.textContent = t('Document compatibility');
  title.tabIndex = -1;
  const note = document.createElement('p'); note.textContent = t('Profiles describe a shared editable subset. Extensions are preserved as protected source; preview may differ from the target application. Choosing a profile never converts your Markdown.');
  const choiceLabel = document.createElement('label'); choiceLabel.textContent = t('Document profile');
  const choice = document.createElement('select'); choice.id = 'profile-choice'; choiceLabel.append(choice);
  for (const profile of profiles) {
    const option = document.createElement('option'); option.value = profile.id; option.textContent = profile.name; choice.append(option);
  }
  const options = document.createElement('fieldset'); options.id = 'profile-options';
  const legend = document.createElement('legend'); legend.textContent = t('Configured MkDocs extensions'); options.append(legend);
  for (const extension of mkdocsOptions) {
    const label = document.createElement('label'), check = document.createElement('input'); check.type = 'checkbox'; check.value = extension;
    label.append(check, document.createTextNode(t(featureNames[extension]))); options.append(label);
  }
  const report = document.createElement('div'); report.id = 'profile-report'; report.setAttribute('aria-live', 'polite');
  const fallback = document.createElement('p'); fallback.id = 'profile-export-note'; fallback.textContent = t('HTML, PDF, DOCX, and print include rendered Mermaid diagrams when available. Other protected blocks, mathematics, and diagrams that cannot render appear as literal Markdown. Continue or cancel.');
  const actions = document.createElement('div'); actions.className = 'dialog-actions';
  const cancel = document.createElement('button'); cancel.textContent = t('Cancel'); cancel.dataset.profile = 'cancel';
  const apply = document.createElement('button'); apply.textContent = t('Apply profile'); apply.dataset.profile = 'apply'; apply.className = 'primary';
  actions.append(cancel, apply); dialog.append(title, note, fallback, choiceLabel, options, report, actions); document.body.append(dialog);
  function selection() {
    return normalizeProfile({ id: choice.value, ...(choice.value === 'mkdocs' ? { extensions: [...options.querySelectorAll('input:checked')].map(input => input.value) } : {}) });
  }
  function fill(config) {
    choice.value = config.id;
    const extensions = config.id === 'mkdocs' ? config.extensions : normalizeProfile('mkdocs').extensions;
    options.querySelectorAll('input').forEach(input => { input.checked = extensions.includes(input.value); });
  }
  function renderReport() {
    const config = selection(), source = getSource(), result = compatibilityReport(source, config, tokenize(source, config));
    options.hidden = config.id !== 'mkdocs';
    report.replaceChildren();
    const summary = document.createElement('p'); summary.textContent = t('Detected features: {0}. Source-only feature types: {1}.', result.features.length, result.sourceOnly); report.append(summary);
    if (!result.features.length) { const p = document.createElement('p'); p.textContent = t('No known extensions detected. Unknown markup and raw HTML remain protected.'); report.append(p); }
    else {
      const list = document.createElement('ul');
      for (const feature of result.features) {
        const item = document.createElement('li'); item.dataset.feature = feature.feature;
        item.textContent = t('{0} · lines {1} · {2} · {3}', t(feature.name), feature.lines.join(', '), feature.enabled ? t('Enabled in profile') : t('Outside selected profile'), feature.editable ? t('Visual editing') : t('Protected source'));
        list.append(item);
      }
      report.append(list);
    }
    if (result.suggestions.length) {
      const p = document.createElement('p'); p.textContent = t('Possible profiles: {0}. Syntax detection is ambiguous; your selection is never changed automatically.', result.suggestions.map(id => profiles.find(profile => profile.id === id).name).join(', ')); report.append(p);
    }
    const protectedNote = document.createElement('p'); protectedNote.textContent = t('Protected source is saved verbatim in Markdown. Edit it through source mode; changes to protected markup require review.'); report.append(protectedNote);
  }
  function storageKey() { return documentKey ? 'markdown-editor.profile.' + documentKey.toLowerCase() : null; }
  function persist() {
    const key = storageKey(); if (!key) return;
    try { localStorage.setItem(key, JSON.stringify(model.profile)); }
    catch { showNotice(t('The document profile could not be remembered. This session keeps the selected profile.'), true); }
  }
  function update() {
    const profile = profiles.find(profile => profile.id === model.profile.id);
    const shortNames = { gfm: 'GFM', commonmark: 'CommonMark', gitlab: 'GitLab', 'php-extra': 'PHP Extra', kramdown: 'kramdown', mkdocs: 'MkDocs', obsidian: 'Obsidian' };
    review.textContent = shortNames[profile.id] + ' ▾'; review.dataset.profileId = profile.id;
    review.title = t('Document profile: {0}. Open compatibility and settings.', profile.name);
    review.setAttribute('aria-label', review.title); review.disabled = ctx.busy;
    const signature = JSON.stringify(model.profile);
    if (signature !== lastProfile) { lastProfile = signature; persist(); }
    if (loadWarning) { loadWarning = false; showNotice(t('The remembered document profile is invalid or unavailable. GitHub Flavored Markdown is selected; review Compatibility to choose another profile.'), true); }
  }
  function loadSelection(key, explicit) {
    documentKey = key ?? null;
    loadWarning = false;
    let selected = explicit;
    try {
      if (selected == null && storageKey()) { const value = localStorage.getItem(storageKey()); if (value != null) selected = JSON.parse(value); }
      const result = normalizeProfile(selected ?? 'gfm'); lastProfile = JSON.stringify(result); return result;
    } catch {
      loadWarning = true;
      lastProfile = JSON.stringify(normalizeProfile('gfm')); return normalizeProfile('gfm');
    }
  }
  function saved(key) { documentKey = key ?? documentKey; persist(); }
  function finish(accepted) { dialog.close(); const callback = complete; complete = null; callback?.(accepted); update(); }
  function open(config = model.profile, forExport = false) {
    if (dialog.open) return Promise.resolve(false);
    exporting = forExport; fill(config); renderReport();
    choice.disabled = exporting; options.querySelectorAll('input').forEach(input => { input.disabled = exporting; });
    fallback.hidden = !exporting; apply.textContent = exporting ? t('Continue export') : t('Apply profile');
    return new Promise(resolve => { complete = resolve; dialog.showModal(); title.focus(); });
  }
  choice.onchange = renderReport; options.onchange = renderReport;
  review.onclick = () => { try { open(); } catch (error) { showNotice(error.message, true); } };
  cancel.onclick = () => finish(false);
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
  apply.onclick = () => {
    try {
      if (!exporting) {
        const config = selection(), source = getSource(); applySource(); history.before(); model.replaceSource(source, config);
        lastProfile = '';
        ctx.changed('profile');
        // Source mode retains its original text and newline policy while interpretation changes.
        if (!sourceMode()) editor.focus({ preventScroll: true });
      }
      finish(true);
    } catch (error) { showNotice(error.message, true); }
  };
  async function prepareExport() {
    const source = getSource();
    const result = compatibilityReport(source, model.profile, tokenize(source, model.profile));
    const protectedBlocks = tokenize(source, model.profile).some(token => !token.supported && token.type !== 'space');
    return result.sourceOnly || protectedBlocks ? open(model.profile, true) : true;
  }
  return { update, loadSelection, saved, prepareExport, get documentKey() { return documentKey; } };
}
