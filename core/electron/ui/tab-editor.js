'use strict';
/**
 * @module electron/ui/tab-editor
 * UI logic for creating, updating and deleting AI tabs in the full-pane editor.
 */
(async () => {
  const heading = document.getElementById('heading');
  const nameInput = document.getElementById('tab-name');
  const urlInput = document.getElementById('tab-url');
  const errorBox = document.getElementById('error');
  const btnSave = document.getElementById('btn-save');
  const btnCancel = document.getElementById('btn-cancel');
  const btnDelete = document.getElementById('btn-delete');

  let currentMode = 'create';
  let editId = null;

  const applyPayload = (payload) => {
    if (!payload) return;
    currentMode = payload.mode || 'create';
    editId = payload.tab ? payload.tab.id : null;
    errorBox.textContent = '';
    if (currentMode === 'edit' && payload.tab) {
      heading.textContent = 'Edit AI Tab';
      nameInput.value = payload.tab.name || '';
      urlInput.value = payload.tab.url || '';
      btnSave.textContent = 'Apply changes';
      btnDelete.classList.remove('hidden');
    } else {
      heading.textContent = 'New AI Tab';
      nameInput.value = '';
      urlInput.value = '';
      btnSave.textContent = 'Create';
      btnDelete.classList.add('hidden');
    }
    nameInput.focus();
  };

  applyPayload(await window.tabEditor.getInitial());
  window.tabEditor.onOpen(applyPayload);

  btnSave.addEventListener('click', async () => {
    errorBox.textContent = '';
    const res = await window.tabEditor.save({ id: editId, name: nameInput.value, url: urlInput.value });
    if (res && !res.ok) errorBox.textContent = res.error || 'Failed to save tab';
  });

  btnCancel.addEventListener('click', () => window.tabEditor.cancel());

  btnDelete.addEventListener('click', async () => {
    if (!editId) return;
    await window.tabEditor.remove(editId);
  });
})();