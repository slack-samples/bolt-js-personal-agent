import { createMCPClient } from '@ai-sdk/mcp';

export const SLACK_MCP_URL = 'https://mcp.slack.com/mcp';

export const slackMcp = {
  /**
   * @param {string} token
   * @returns {Promise<{ tools: () => Promise<import('ai').ToolSet>, close: () => Promise<void> }>}
   */
  async connectAsUser(token) {
    return await createMCPClient({
      transport: {
        type: 'http',
        url: SLACK_MCP_URL,
        headers: { Authorization: `Bearer ${token}` },
      },
    });
  },
};
