'use strict';
/**
 * @module electron/navigation
 * Decides which URLs an AI view may open. Everything else is handed to the system browser.
 */

/**
 * True when the URL is https and its host is one of the allowed hosts or a subdomain of one.
 * @param {string} url
 * @param {string[]} hosts Allowed host names, for example ["deepseek.com"].
 * @returns {boolean}
 */
function isAllowedNavigation(url, hosts) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }          // an unparsable URL is simply not allowed
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

/**
 * True when a URL is safe to hand to the system browser (https only).
 * @param {string} url
 * @returns {boolean}
 */
function isSafeExternal(url) {
  try { return new URL(url).protocol === 'https:'; } catch { return false; }
}

module.exports = { isAllowedNavigation, isSafeExternal };
