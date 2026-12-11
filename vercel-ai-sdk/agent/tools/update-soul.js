import { tool } from 'ai';
import { z } from 'zod';

import { AgentDeps } from '../deps.js';
import { saveSoul } from '../soul.js';

export const updateSoul = tool({
  description: "Update the owner's soul file.",
  inputSchema: z.object({
    markdown: z.string().describe('The new soul content as markdown.'),
  }),
  contextSchema: z.object({ deps: z.instanceof(AgentDeps) }),
  execute: async ({ markdown }, { context: { deps } }) => {
    if (!deps.isOwner || !deps.isPrivateReply) {
      return 'Only the owner can change the soul, in a direct message.';
    }

    if (!markdown.trim()) {
      return "The soul can't be empty.";
    }

    try {
      await saveSoul(markdown);
    } catch (e) {
      const err = /** @type {any} */ (e);
      return `Could not save your soul: ${err.message}`;
    }
    return 'Saved your soul.';
  },
});
