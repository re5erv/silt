'use strict';
/**
 * @module electron/ui/sidebar
 * Page script of the sidebar: builds the scrollable list of AI tabs with edit buttons,
 * the bottom "+" button, context paste, Autowork switch and speed slider.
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