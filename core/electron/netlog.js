'use strict';
/**
 * @module electron/netlog
 * Logs failed network requests of one session, once per host and error, so a blocked or broken host
 * shows up in the log file with its error name instead of only in the console.
 */

/**
 * Starts logging failed requests of a session.
 * @param {{webRequest: {onErrorOccurred: Function}}} session An Electron session.
 * @param {import('../logger').Logger} logger
 * @returns {void}
 */
function watchNetworkErrors(session, logger) {
  const seen = new Set();
  session.webRequest.onErrorOccurred((details) => {
    if (details.error === 'net::ERR_ABORTED') return;                 // a request the page cancelled itself: normal
    let host;
    try { host = new URL(details.url).host; } catch (err) { host = String(details.url).slice(0, 60); }
    const id = `${host} ${details.error}`;
    if (seen.has(id)) return;
    seen.add(id);
    logger.warn(`network error ${details.error} for ${host} (${details.resourceType})`);
  });
}

module.exports = { watchNetworkErrors };
