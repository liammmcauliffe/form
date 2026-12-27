/** Form's MCP server. The agent's app, such as ChatGPT, starts it and talks to it over stdin and stdout. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Link } from './link.js';
import { shorten } from './replies.js';
import { markSensitive } from './sensitive.js';
import { tools } from './tools/index.js';

const server = new McpServer({ name: 'form', version: '0.9.0' });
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
      try {
        const result = shorten(markSensitive(await tool.run(input, link, confirmAgreement())));
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (/** @type {any} */ error) {
        const text = JSON.stringify({ error: error.code ?? 'internal', message: error.message });
        return { isError: true, content: [{ type: 'text', text }] };
      }
    },
  );
}

await server.connect(new StdioServerTransport());
