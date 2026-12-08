'use strict';
/**
 * @module adapters/kimi
 * Selectors for Kimi web chat (kimi.com / kimi.moonshot.cn).
 */

module.exports = {
  id: 'kimi',
  editor: [
    '[data-testid="msh-chatinput-editor"]',
    '.chat-input-editor[contenteditable="true"]',
    'div[contenteditable="true"]',
    'textarea',
  ],
  send: [
    '[data-testid="msh-chatinput-send-button"]',
    'button.send-button',
    '.send-button-container button',
    'button[type="submit"]',
  ],
  stopIcon: null,
  stopButton: '[data-testid="msh-chatinput-stop-button"], .stop-button',
  replies: '.segment-avatar + .segment-container .segment-content-box, .segment-assistant .markdown-body, .markdown-body',
  exclude: null,
};
