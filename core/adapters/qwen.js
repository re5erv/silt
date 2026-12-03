'use strict';
/**
 * @module adapters/qwen
 * Selectors for chat.qwen.ai, carried over from Resolute. The site has no "stop" marker we know of,
 * so a reply counts as finished after a longer quiet period.
 */

module.exports = {
  id: 'qwen',
  editor: ['textarea.message-input-textarea', '#chat-input', 'textarea'],
  send: ['.message-input-right-button-send', '#send-message-button', 'button[type=submit]'],
  replies: '.response-message-content.phase-answer',
  settleMs: 2500,
};
