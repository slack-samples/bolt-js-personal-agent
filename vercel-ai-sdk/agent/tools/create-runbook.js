import { tool } from 'ai';
import { z } from 'zod';

import { AgentDeps } from '../deps.js';

export const createRunbook = tool({
  description:
    'Create a runbook as a tab in the current channel so the whole team can read and edit it.\n\n' +
    'Only create a runbook when `list_runbooks` shows none that covers the topic.',
  inputSchema: z.object({
    topic: z
      .string()
      .describe("What the runbook covers, such as `Rotating the signing secret`. It's titled `Runbook: <topic>`."),
    markdown: z
      .string()
      .describe('The runbook as markdown, with short sections for when to use it, the steps, and who to ask.'),
  }),
  contextSchema: z.object({ deps: z.instanceof(AgentDeps) }),
  execute: async ({ topic, markdown }, { context: { deps } }) => {
    try {
      const created = await deps.client.canvases.create({
        title: `Runbook: ${topic}`,
        document_content: {
          type: 'markdown',
          markdown,
        },
        channel_id: deps.channelId,
      });
      const { file } = await deps.client.files.info({
        file: /** @type {string} */ (created.canvas_id),
      });
      return `Created [${file?.title}](${file?.permalink}).`;
    } catch (e) {
      const err = /** @type {any} */ (e);
      if (err.data?.detail) {
        return (
          `Could not create the runbook: ${err.data.error} (${err.data.detail}). ` +
          'Fix the markdown and call create_runbook again.'
        );
      }
      return `Could not create the runbook: ${err.data?.error || err.message}`;
    }
  },
});
