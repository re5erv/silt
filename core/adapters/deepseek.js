'use strict';
/**
 * @module adapters/deepseek
 * Selectors for chat.deepseek.com, carried over from Resolute. They follow the site's markup and can break when it changes.
 */

module.exports = {
  id: 'deepseek',
  editor: ['textarea#chat-input', 'textarea'],
  send: ['.ds-button--primary'],
  stopIcon: 'rect',                    // the send button shows a square while the AI is writing
  replies: '.ds-markdown',             // one element per AI reply; your own messages do not match
  exclude: '.ds-think-content',        // the "thinking" block is not part of the answer
};
