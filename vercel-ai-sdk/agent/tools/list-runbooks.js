import { tool } from 'ai';
import { z } from 'zod';

import { AgentDeps } from '../deps.js';
import { channelRunbooks } from './channel-runbooks.js';

export const listRunbooks = tool({
  description:
    'List the runbooks in this channel: canvases titled `Runbook: <topic>`.\n\n' +
    'Call this before answering a request or writing a runbook, then read the ' +
    'one that covers the topic with `read_runbook`.',
  inputSchema: z.object({}),
  contextSchema: z.object({ deps: z.instanceof(AgentDeps) }),
  execute: async (_input, { context: { deps } }) => {
    let runbooks;
    try {
      runbooks = await channelRunbooks(deps);
    } catch (e) {
      const err = /** @type {any} */ (e);
      return `Could not list runbooks: ${err.data?.error || err.message}`;
    }

    const result = runbooks.map((file) => `- [${file.title}](${file.permalink}) (\`${file.id}\`)`);
    if (result.length === 0) {
      return 'No runbooks yet.';
    }
    return result.join('\n');
  },
});
