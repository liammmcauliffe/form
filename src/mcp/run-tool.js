/** Runs one of Form's tools. The MCP server and `form call` both use this, so they give the same answers. */
import { shorten } from './replies.js';
import { markDecisions } from './decisions.js';
import { markSensitive } from './sensitive.js';

/**
 * @param {import('./tools/index.js').Tool} tool @param {any} input @param {import('./link.js').Link} link
 * @param {import('./tools/index.js').ConfirmAgreement} [confirmAgreement]
 * @returns {Promise<{text: string, isError: boolean}>}
 */
export async function runTool(tool, input, link, confirmAgreement) {
  try {
    return { text: JSON.stringify(shorten(markDecisions(markSensitive(await tool.run(input, link, confirmAgreement))))), isError: false };
  } catch (/** @type {any} */ error) {
    return { text: JSON.stringify({ error: error.code ?? 'internal', message: error.message }), isError: true };
  }
}
