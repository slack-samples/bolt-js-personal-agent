import { AgentDeps, runAgent } from '../../agent/index.js';
import { buildReplyDeps } from '../../agent/reply-deps.js';
import { conversationStore, stopStore } from '../../thread-context/index.js';
import { buildFeedbackBlocks } from '../views/feedback-builder.js';

const LEARNED_SUBTYPES = new Set([undefined, 'file_share', 'thread_broadcast']);

const RUNBOOK_WRITES = new Set(['create_runbook']);

/**
 * @param {import('@slack/types').MessageEvent} event
 * @returns {event is import('@slack/types').GenericMessageEvent | import('@slack/types').FileShareMessageEvent | import('@slack/types').ThreadBroadcastMessageEvent}
 */
function isLearnedMessageEvent(event) {
  return LEARNED_SUBTYPES.has(event.subtype);
}

/** @type {Map<string, Promise<string | undefined>>} */
const botUserIds = new Map();

/**
 * @param {import('@slack/web-api').WebClient} client
 * @param {import('@slack/bolt').Context} context
 * @returns {Promise<string | undefined>}
 */
async function resolveBotUserId(client, context) {
  if (context.botUserId) return context.botUserId;
  const token = context.botToken ?? '';
  let botUserId = botUserIds.get(token);
  if (!botUserId) {
    botUserId = client.auth.test().then((response) => response.user_id);
    botUserIds.set(token, botUserId);
    botUserId.catch(() => botUserIds.delete(token));
  }
  return await botUserId;
}

/**
 * Reply to direct messages and to replies in threads the agent is part of, and learn from
 * other channel messages, adding anything they settle to runbooks. Channel messages that
 * mention the agent are left to app_mention.
 * @param {import('@slack/bolt').AllMiddlewareArgs & import('@slack/bolt').SlackEventMiddlewareArgs<'message'>} args
 * @returns {Promise<void>}
 */
export async function handleMessage(args) {
  const { client, context, event, logger } = args;
  if ('bot_id' in event && event.bot_id) return;
  if (!isLearnedMessageEvent(event)) return;

  if (event.channel_type === 'im') {
    await replyToMessage(args, event, true);
    return;
  }

  let botUserId;
  try {
    botUserId = await resolveBotUserId(client, context);
  } catch (e) {
    logger.error(`Failed to handle message: ${e}`);
    return;
  }
  if (botUserId && (event.text ?? '').includes(`<@${botUserId}>`)) return;

  if (event.thread_ts && (await conversationStore.hasAnyConversation(event.channel, event.thread_ts))) {
    await replyToMessage(args, event, false);
    return;
  }

  await learnFromMessage(args, event);
}

/**
 * @param {import('@slack/bolt').AllMiddlewareArgs & import('@slack/bolt').SlackEventMiddlewareArgs<'message'>} args
 * @param {import('@slack/types').GenericMessageEvent | import('@slack/types').FileShareMessageEvent | import('@slack/types').ThreadBroadcastMessageEvent} event
 * @param {boolean} isDm
 * @returns {Promise<void>}
 */
async function replyToMessage({ client, context, logger, say, sayStream }, event, isDm) {
  const isStopped = () => stopStore.isStopped(event.channel, event.thread_ts || event.ts, event.ts);
  try {
    const channelId = event.channel;
    const text = event.text ?? '';

    const threadTs = event.thread_ts || event.ts;
    const userId = /** @type {string} */ (context.userId);

    const history = await conversationStore.getHistory(channelId, threadTs, userId);

    await client.agents.sessions.setStatus({ channel_id: channelId, thread_ts: threadTs, status: 'processing' });

    /** @type {import('ai').ModelMessage[]} */
    const messages = [...(history ?? []), { role: 'user', content: text }];

    const deps = buildReplyDeps(client, context, event, isDm);
    const result = await runAgent(messages, deps, isStopped);
    if (await isStopped()) return;

    const streamer = sayStream();
    await streamer.append({ markdown_text: result.text });
    const feedbackBlocks = buildFeedbackBlocks();
    await streamer.stop({ blocks: feedbackBlocks });

    try {
      await conversationStore.setHistory(channelId, threadTs, userId, result.messages);
    } catch (e) {
      logger.error(`Failed to save the conversation history: ${e}`);
    }
  } catch (e) {
    if (await isStopped()) return;
    logger.error(`Failed to handle message: ${e}`);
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
  }
}

/**
 * @param {import('@slack/bolt').AllMiddlewareArgs & import('@slack/bolt').SlackEventMiddlewareArgs<'message'>} args
 * @param {import('@slack/types').GenericMessageEvent | import('@slack/types').FileShareMessageEvent | import('@slack/types').ThreadBroadcastMessageEvent} event
 * @returns {Promise<void>}
 */
async function learnFromMessage({ client, context, logger }, event) {
  try {
    const deps = new AgentDeps(
      client,
      /** @type {string} */ (context.userId),
      event.channel,
      event.thread_ts || event.ts,
      event.ts,
      {
        userToken: undefined,
        isOwner: false,
        isPrivateReply: false,
        isLearning: true,
      },
    );
    const result = await runAgent(
      [{ role: 'user', content: `Learn from this channel message:\n\n${event.text ?? ''}` }],
      deps,
    );
    if (result.toolNames.some((name) => RUNBOOK_WRITES.has(name))) {
      await client.chat.postEphemeral({
        channel: event.channel,
        markdown_text: result.text,
        thread_ts: event.thread_ts,
        user: /** @type {string} */ (context.userId),
      });
    }
  } catch (e) {
    logger.error(`Failed to learn from message: ${e}`);
  }
}
