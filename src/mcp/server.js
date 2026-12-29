/** Form's MCP server. The agent's app, such as ChatGPT, starts it and talks to it over stdin and stdout. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { VERSION } from '../shared/version.js';
import { Link } from './link.js';
import { runTool } from './run-tool.js';
import { tools } from './tools/index.js';

const server = new McpServer({ name: 'form', version: VERSION });
const link = new Link();

/** @returns {import('./tools/index.js').ConfirmAgreement | undefined} */
function confirmAgreement() {
  if (!server.server.getClientCapabilities()?.elicitation?.form) return undefined;
  return async (question) => {
    try {
      const result = await server.server.elicitInput({
        mode: 'form',
        message: question,
        requestedSchema: {
          type: 'object',
          properties: {
            answer: { type: 'string', title: 'Your answer', enum: ['Yes', 'No'] },
          },
          required: ['answer'],
        },
      });
      if (result.action !== 'accept') return undefined;
      const answer = result.content?.answer;
      return answer === 'Yes' || answer === 'No' ? answer : undefined;
    } catch {
      return undefined;
    }
  };
}

for (const tool of tools) {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.input,
      annotations: { readOnlyHint: tool.readOnly ?? false },
    },
    async (/** @type {any} */ input) => {
      const { text, isError } = await runTool(tool, input, link, confirmAgreement());
      return { ...(isError ? { isError } : {}), content: [{ type: 'text', text }] };
    },
  );
}

// An app that has gone can't read replies. That mustn't stop the tools still under way, so only its
// commands are closed, and the server ends once those tools have finished.
process.stdout.on('error', () => process.stdin.destroy());

await server.connect(new StdioServerTransport());
