'use strict';
/**
 * @module electron/ui/sidebar
 * Page script of the sidebar: builds the scrollable list of AI tabs with edit buttons,
 * the bottom "+" button, the plugin list (presets with a radio on top, skills with checkboxes below) with the controls of every
 * active plugin (input folder, executable, switches, quick actions), context paste, Autowork switch and speed slider.
 */
(async () => {
  const list = document.getElementById('ais');
  const addBtn = document.getElementById('add-ai');
  for (const [id, action] of [['nav-back', 'back'], ['nav-forward', 'forward'], ['nav-reload', 'reload'], ['nav-home', 'home']]) {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', () => window.silt.navigate(action));
  }

  const authBtn = document.getElementById('nav-auth');
  if (authBtn) authBtn.addEventListener('click', () => window.silt.browserLogin());
  const healBtn = document.getElementById('nav-heal');
  if (healBtn) healBtn.addEventListener('click', () => window.silt.healLayout());

  const rows = new Map();
  let activeTabId = null;

  const mark = (id) => {
    activeTabId = id;
    for (const [bid, btn] of rows) btn.setAttribute('aria-current', String(bid === id));
  };

  const renderTabs = (ais, active) => {
    while (list.firstChild) list.removeChild(list.firstChild);
    rows.clear();
    for (const ai of ais) {
      const item = document.createElement('li');
      item.className = 'ai-row';

      const selectBtn = document.createElement('button');
      selectBtn.type = 'button';
      selectBtn.className = 'ai-select';
      selectBtn.textContent = ai.name;
      selectBtn.addEventListener('click', () => window.silt.select(ai.id));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'ai-edit';
      editBtn.title = 'Edit tab';
      editBtn.textContent = '\u270E';
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.silt.openEditTab(ai.id);
      });

      item.appendChild(selectBtn);
      item.appendChild(editBtn);
      list.appendChild(item);
      rows.set(ai.id, selectBtn);
    }
    mark(active !== undefined ? active : activeTabId);
  };

  const state = await window.silt.getState();
  if (!state) return;
  renderTabs(state.ais, state.active);
  window.silt.onActive(mark);
  window.silt.onTabsUpdated(renderTabs);

  if (addBtn) {
    addBtn.addEventListener('click', () => window.silt.openCreateTab());
  }

  const status = document.getElementById('status');
  status.textContent = state.status || '';
  window.silt.onStatus((text) => { status.textContent = text; });

  const section = document.getElementById('plugin-section');
  const pluginList = document.getElementById('plugin-list');
  const panelsBox = document.getElementById('plugin-panels');

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const clear = (node) => { while (node.firstChild) node.removeChild(node.firstChild); };

  /** One row of the list: a radio for a preset (one at a time), a checkbox for a skill (any number). */
  const pluginRow = (p) => {
    const isPreset = p.kind === 'preset';
    const item = el('li', 'plugin-item');
    const btn = el('button', 'plugin-row');
    btn.type = 'button';
    btn.setAttribute('role', isPreset ? 'radio' : 'checkbox');
    btn.setAttribute('aria-checked', String(p.active));
    btn.title = p.summary || p.description || '';
    btn.appendChild(el('span', 'plugin-mark', isPreset ? (p.active ? '\u25C9' : '\u25CB') : (p.active ? '\u2611' : '\u2610')));
    btn.appendChild(el('span', 'plugin-name', p.name));
    if (isPreset) btn.appendChild(el('span', 'plugin-badge', 'preset'));
    btn.addEventListener('click', () => {
      if (isPreset) { if (!p.active) window.silt.selectPlugin(p.id); } else window.silt.toggleSkill(p.id, !p.active);
    });
    item.appendChild(btn);
    return item;
  };

  const pathButton = (panel, text, path, onClick) => {
    const frag = document.createDocumentFragment();
    const btn = el('button', 'context-btn', text);
    btn.type = 'button';
    btn.addEventListener('click', onClick);
    const shown = el('div', 'plugin-path', path || 'not set');
    shown.title = path || '';
    frag.appendChild(btn);
    frag.appendChild(shown);
    return frag;
  };

  const switchControl = (panel, sw) => {
    if (sw.kind === 'select') {
      const wrap = el('div', 'plugin-switch-group');
      wrap.appendChild(el('div', 'slider-caption', sw.label));
      const bar = el('div', 'plugin-seg-bar');
      for (const opt of sw.options) {
        const btn = el('button', 'plugin-seg-btn', opt.label);
        btn.type = 'button';
        btn.setAttribute('aria-pressed', String(sw.value === opt.id));
        btn.addEventListener('click', () => window.silt.setPluginSwitch(panel.id, sw.id, opt.id));
        bar.appendChild(btn);
      }
      wrap.appendChild(bar);
      return wrap;
    }
    const lbl = el('label', 'toggle');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(sw.value);
    input.addEventListener('change', () => window.silt.setPluginSwitch(panel.id, sw.id, input.checked));
    lbl.appendChild(el('span', '', sw.label));
    lbl.appendChild(input);
    lbl.appendChild(el('span', 'switch'));
    return lbl;
  };

  /** The controls of one active plugin: input folder, executable, switches, quick actions. */
  const panelBox = (panel, showTitle) => {
    const box = el('div', 'plugin-panel');
    if (showTitle) box.appendChild(el('div', 'plugin-panel-title', panel.name));
    if (panel.input) box.appendChild(pathButton(panel, `Set Input Folder: ${panel.input.label}`, panel.input.dir, () => window.silt.pickInputFolder(panel.id)));
    if (panel.executor) box.appendChild(pathButton(panel, `Set ${panel.executor.label}`, panel.executor.path, () => window.silt.pickExecutorFile(panel.id)));
    if (panel.switches.length) {
      const sw = el('div', 'plugin-switches');
      for (const s of panel.switches) sw.appendChild(switchControl(panel, s));
      box.appendChild(sw);
    }
    if (panel.quickActions.length) {
      const quick = el('div', 'quick-actions');
      for (const a of panel.quickActions) {
        const btn = el('button', 'context-btn quick-btn', a.label);
        btn.type = 'button';
        btn.addEventListener('click', () => window.silt.runQuickAction(panel.id, a.id));
        quick.appendChild(btn);
      }
      box.appendChild(quick);
    }
    return box;
  };

  const renderPlugins = (view) => {
    if (!section || !view) return;
    section.hidden = view.plugins.length < 2 && view.panels.length === 0;        // with only the default preset the sidebar looks as it always did
    clear(pluginList);
    let skillsStarted = false;
    for (const p of view.plugins) {
      const row = pluginRow(p);
      if (p.kind === 'skill' && !skillsStarted) { skillsStarted = true; row.classList.add('plugin-first-skill'); }
      pluginList.appendChild(row);
    }
    pluginList.setAttribute('role', 'group');
    clear(panelsBox);
    for (const panel of view.panels) panelsBox.appendChild(panelBox(panel, view.panels.length > 1));
  };

  renderPlugins(await window.silt.getPluginsState());
  window.silt.onPluginsUpdated(renderPlugins);

  const pasteBtn = document.getElementById('paste-context');
  if (pasteBtn) pasteBtn.addEventListener('click', () => window.silt.pasteContext());

  const autowork = document.getElementById('autowork');
  if (autowork) {
    autowork.checked = Boolean(await window.silt.getAutoSend());
    autowork.addEventListener('change', () => window.silt.setAutoSend(autowork.checked));
    window.silt.onAutoSend((enabled) => { autowork.checked = Boolean(enabled); });
  }

  const slider = document.getElementById('speed-slider');
  const modeSpans = document.querySelectorAll('.slider-grid span[data-mode]');
  const applyMode = (raw) => {
    const idx = Math.max(0, Math.min(2, Number(raw) || 0));
    if (slider) slider.value = String(idx);
    for (const span of modeSpans) {
      span.classList.toggle('active', Number(span.dataset.mode) === idx);
    }
  };
  if (slider) {
    applyMode(await window.silt.getSpeedMode());
    slider.addEventListener('input', () => {
      const idx = Number(slider.value);
      applyMode(idx);
      window.silt.setSpeedMode(idx);
    });
    window.silt.onSpeedMode(applyMode);
  }
})();
