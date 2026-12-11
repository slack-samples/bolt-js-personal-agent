import { tool } from 'ai';
import { z } from 'zod';

import { AgentDeps } from '../deps.js';
import { channelRunbooks } from './channel-runbooks.js';

export const readRunbook = tool({
  description: "Read a runbook's content as markdown.\n\nRead a runbook before you answer from it.",
  inputSchema: z.object({
    canvas_id: z.string().describe("The runbook's canvas ID from `list_runbooks`, such as `F0123ABCD`."),
  }),
  contextSchema: z.object({ deps: z.instanceof(AgentDeps) }),
  execute: async ({ canvas_id }, { context: { deps } }) => {
    let runbooks;
    try {
      runbooks = await channelRunbooks(deps);
    } catch (e) {
      const err = /** @type {any} */ (e);
      return `Could not read the runbook: ${err.data?.error || err.message}`;
    }

    if (!runbooks.some((file) => file.id === canvas_id)) {
      return "That runbook isn't available here.";
    }

    try {
      const response = await deps.client.canvases.getContent({
        canvas_id,
      });
      return response.content ?? '';
    } catch (e) {
      const err = /** @type {any} */ (e);
      return `Could not read the runbook: ${err.data?.error || err.message}`;
    }
  },
});
