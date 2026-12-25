/** Form's MCP server. The agent's app, such as ChatGPT, starts it and talks to it over stdin and stdout. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Link } from './link.js';
import { shorten } from './replies.js';
import { markSensitive } from './sensitive.js';
import { tools } from './tools/index.js';

const server = new McpServer({ name: 'form', version: '0.1.0' });
const link = new Link();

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
        const result = shorten(markSensitive(await tool.run(input, link)));
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (/** @type {any} */ error) {
        const text = JSON.stringify({ error: error.code ?? 'internal', message: error.message });
        return { isError: true, content: [{ type: 'text', text }] };
      }
    },
  );
}

await server.connect(new StdioServerTransport());
