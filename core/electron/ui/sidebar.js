'use strict';
/**
 * @module electron/ui/sidebar
 * Page script of the sidebar: builds the list of AIs and wires the context button, Autowork switch and speed slider.
 * Text is set with textContent only.
 */
(async () => {
  const list = document.getElementById('ais');
  const buttons = new Map();
  const mark = (id) => { for (const [bid, b] of buttons) b.setAttribute('aria-current', String(bid === id)); };

  const state = await window.silt.getState();
  if (!state) return;
  for (const ai of state.ais) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = ai.name;
    button.addEventListener('click', () => window.silt.select(ai.id));
    item.appendChild(button);
    list.appendChild(item);
    buttons.set(ai.id, button);
  }
  mark(state.active);
  window.silt.onActive(mark);
  const status = document.getElementById('status');
  status.textContent = state.status || '';
  window.silt.onStatus((text) => { status.textContent = text; });

  const pasteBtn = document.getElementById('paste-context');
  if (pasteBtn) {
    pasteBtn.addEventListener('click', () => window.silt.pasteContext());
  }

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
