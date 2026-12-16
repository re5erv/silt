'use strict';
/**
 * @module pipeline/turn
 * One AI reply from start to finish: skip it if it was handled, read the commands (parser), run them (MCP),
 * and send or paste the results back into the same chat. Replies are handled one at a time, in order.
 */
const crypto = require('crypto');
const { parseReply } = require('../parser');

const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}\n...[${text.length - max} more characters not shown]` : text);

/**
 * Writes the message that carries the results (and the parser's remarks) back to the AI.
 * @param {{tool: string, isError: boolean, text: string}[]} results
 * @param {string|null} feedback
 * @param {number} maxChars Limit for one result.
 * @returns {string}
 */
function formatResults(results, feedback, maxChars) {
  const parts = results.length ? ['Results of your commands:'] : [];
  results.forEach((r, i) => parts.push(`${i + 1}. ${r.tool}: ${r.isError ? 'ERROR' : 'OK'}\n${clip(r.text, maxChars)}`));
  if (feedback) parts.push(feedback);
  return parts.join('\n\n');
}

/**
 * Creates the pipeline.
 * @param {{mcp: {call: Function}, tools: object[] | (() => object[]), ledger: {has: Function, add: Function}, pacer: {acquire: Function},
 *          send: (aiId: string, text: string) => Promise<{ok: boolean, pastedOnly?: boolean, error?: string}>, logger: import('../logger').Logger,
 *          maxResultChars: number, status?: (text: string) => void, isAutoSend?: () => boolean}} deps
 * @returns {{handleReply: (reply: {aiId: string, path: string, index: number, text: string}) => Promise<void>}}
 */
function createPipeline({ mcp, tools, ledger, pacer, send, logger, maxResultChars, status = () => {}, isAutoSend = () => true }) {
  async function run(reply) {
    const key = [reply.aiId, reply.path, reply.index, crypto.createHash('sha1').update(reply.text).digest('hex').slice(0, 16)].join('|');
    if (ledger.has(key)) return;
    ledger.add(key);
    const parsed = parseReply(reply.text, typeof tools === 'function' ? tools() : tools);
    if (!parsed.commands.length && !parsed.problems.length) return;
    const names = parsed.commands.map((c) => c.tool).join(', ');
    logger.info(`${reply.aiId}: ${parsed.commands.length} command(s) [${names}], ${parsed.problems.length} problem(s), repairs: ${JSON.stringify(parsed.repaired)}`);
    status(`${reply.aiId}: running ${parsed.commands.length} command(s)${parsed.problems.length ? `, ${parsed.problems.length} unreadable` : ''}`);
    const results = [];
    for (const cmd of parsed.commands) {
      try {
        results.push({ tool: cmd.tool, ...(await mcp.call(cmd.tool, cmd.arguments)) });
      } catch (err) {
        logger.error(`${cmd.tool} failed`, err);
        results.push({ tool: cmd.tool, isError: true, text: `the command could not be run (${err.message})` });
      }
    }
    const auto = isAutoSend();
    const slot = await pacer.acquire({
      skipDelay: !auto,
      onWait: (ms) => status(`${reply.aiId}: waiting ${Math.ceil(ms / 1000)}s before sending...`),
    });
    if (!slot.ok) {
      const minutes = Math.ceil(slot.retryInMs / 60000);
      logger.warn(`${reply.aiId}: hourly message limit reached, results not sent (next slot in about ${minutes} min)`);
      status(`Paused: hourly message limit reached, next slot in about ${minutes} min`);
      return;
    }
    const sent = await send(reply.aiId, formatResults(results, parsed.feedback, maxResultChars));
    if (sent.ok) {
      const action = sent.pastedOnly ? 'results pasted' : 'results sent';
      status(`${reply.aiId}: ${parsed.commands.length} command(s) done, ${action}`);
    } else {
      logger.error(`${reply.aiId}: could not send the results: ${sent.error}`);
      status(`${reply.aiId}: could not send the results (${sent.error})`);
    }
  }

  let chain = Promise.resolve();
  return {
    handleReply(reply) {
      chain = chain.then(() => run(reply)).catch((err) => logger.error('pipeline failed', err));
      return chain;
    },
  };
}

module.exports = { createPipeline, formatResults };
