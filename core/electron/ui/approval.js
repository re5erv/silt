'use strict';
/**
 * @module electron/ui/approval
 * Page script for the command confirmation overlay. Uses textContent only.
 */
(async () => {
  const cmdEl = document.getElementById('command');
  const denyBtn = document.getElementById('deny');
  const allowBtn = document.getElementById('allow');

  const titleEl = document.getElementById('title');
  const hintEl = document.getElementById('hint');
  const show = (command) => {
    const plugin = String(command || '').startsWith('Plugin tool:');          // a plugin tool, not a command in roof/
    titleEl.textContent = plugin ? 'Allow this plugin tool?' : 'Run command in project folder?';
    hintEl.textContent = plugin ? 'It can run code on your computer. Review before allowing:' : 'Target directory: roof/';
    cmdEl.textContent = command || '';
    denyBtn.focus();
  };

  window.siltApproval.onCommand(show);
  const current = await window.siltApproval.getCommand();
  if (current) show(current);

  denyBtn.addEventListener('click', () => window.siltApproval.decide(false));
  allowBtn.addEventListener('click', () => window.siltApproval.decide(true));

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') window.siltApproval.decide(false);
    if (e.key === 'Enter' && document.activeElement !== denyBtn) window.siltApproval.decide(true);
  });
})();
