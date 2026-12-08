'use strict';
/**
 * @module quirks/qwen
 * Site-specific DOM workarounds for chat.qwen.ai (such as auto-dismissing A/B response preference prompts).
 */

/**
 * Returns a self-contained browser script that resolves Qwen UI interruptions.
 * @returns {string}
 */
function getQuirkScript() {
  return `(() => {
    if (window.__siltQwenQuirk) return;
    window.__siltQwenQuirk = true;
    setInterval(() => {
      const text = document.body ? document.body.innerText : '';
      if (!/какой ответ вам нравится больше|which response do you prefer/i.test(text)) return;
      const buttons = Array.from(document.querySelectorAll('button'));
      const pick = buttons.find((b) => !b.disabled && /выбрать|предпочесть|prefer|select|choose|этот ответ|ответ a|response a/i.test(b.textContent || ''));
      if (pick) pick.click();
    }, 800);
  })()`;
}

module.exports = { getQuirkScript };
