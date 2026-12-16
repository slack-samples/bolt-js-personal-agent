import { assistant, user } from '@openai/agents';

import { runAgent } from '../../agent/index.js';
import { buildReplyDeps } from '../../agent/reply-deps.js';
import { conversationStore, runStore } from '../../thread-context/index.js';
import { buildFeedbackBlocks } from '../views/feedback-builder.js';

export const MENTION_GREETING = "Hey there! How can I help you? Ask me anything and I'll do my best.";

/**
 * Handle app_mention events and run the agent.
 * @param {import('@slack/bolt').AllMiddlewareArgs & import('@slack/bolt').SlackEventMiddlewareArgs<'app_mention'>} args
 * @returns {Promise<void>}
 */
export async function handleAppMentioned({ client, context, event, logger, say, sayStream }) {
  if (event.bot_id) return;

  const run = runStore.start(event.channel, event.thread_ts || event.ts, event.ts);
  try {
    const channelId = event.channel;
    const text = event.text || '';
    const threadTs = event.thread_ts || event.ts;
    const userId = /** @type {string} */ (context.userId);

    const cleanedText = text.replaceAll(`<@${context.botUserId}>`, '').trim();

    if (!cleanedText) {
      await say({ text: MENTION_GREETING, thread_ts: threadTs });
      const history = conversationStore.getHistory(channelId, threadTs, userId) ?? [];
      conversationStore.setHistory(channelId, threadTs, userId, [...history, user(text), assistant(MENTION_GREETING)]);
      return;
    }

    await client.agents.sessions.setStatus({ channel_id: channelId, thread_ts: threadTs, status: 'processing' });

    const history = conversationStore.getHistory(channelId, threadTs, userId);
    /** @type {string | import('@openai/agents').AgentInputItem[]} */
    const inputItems = history ? [...history, { role: 'user', content: cleanedText }] : cleanedText;

    const deps = buildReplyDeps(client, context, event, false);
    const result = await runAgent(inputItems, deps, run.signal);
    if (run.signal.aborted) return;

    const streamer = sayStream();
    await streamer.append({ markdown_text: result.finalOutput });
    const feedbackBlocks = buildFeedbackBlocks();
    await streamer.stop({ blocks: feedbackBlocks });

    conversationStore.setHistory(channelId, threadTs, userId, result.history);
  } catch (e) {
    if (run.signal.aborted) return;
    logger.error(`Failed to handle app mention: ${e}`);
    try {
      await say({
        text: `:warning: Something went wrong! (${e})`,
        thread_ts: event.thread_ts || event.ts,
      });
    } finally {
      await client.agents.sessions.setStatus({
        channel_id: event.channel,
        thread_ts: event.thread_ts || event.ts,
        status: 'active',
      });
    }
  } finally {
    runStore.finish(event.channel, event.thread_ts || event.ts, run);
  }
}
