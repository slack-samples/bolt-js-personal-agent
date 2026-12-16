import assert from 'node:assert';
import { beforeEach, describe, it, mock } from 'node:test';

import { ERROR_REPLY } from '../../../agent/index.js';
import { handleMessage } from '../../../listeners/events/message.js';
import { conversationStore, stopStore } from '../../../thread-context/index.js';
import {
  fakeModel,
  fakeSlackMcp,
  freshStores,
  instructions,
  textReply,
  toolCallReply,
  toolNames,
  unlessAborted,
  withOwner,
} from '../../helpers.js';

describe('handleMessage', () => {
  let client;
  let logger;
  let streamer;
  let mcp;
  let context;

  beforeEach((t) => {
    freshStores(t);
    withOwner(t, null);
    mcp = fakeSlackMcp(t);
    streamer = {
      append: mock.fn(async () => {}),
      stop: mock.fn(async () => {}),
    };
    client = {
      agents: { sessions: { setStatus: mock.fn(async () => {}) } },
      canvases: {
        create: mock.fn(async () => ({
          ok: true,
          canvas_id: 'F123',
        })),
      },
      chat: { postEphemeral: mock.fn(async () => ({ ok: true })) },
      files: {
        info: mock.fn(async () => ({
          ok: true,
          file: {
            permalink: 'https://example.com/F123',
            title: 'Runbook: Deploys',
          },
        })),
      },
    };
    logger = { error: mock.fn() };
    context = {
      botUserId: 'UB0T',
      userId: 'U123',
      userToken: 'xoxp-123',
    };
  });

  /**
   * @param {Record<string, any>} event
   * @param {Record<string, any>} [overrides]
   */
  async function handle(event, overrides = {}) {
    await handleMessage(
      /** @type {any} */ ({
        client,
        context,
        event: {
          channel: 'C123',
          ...event,
        },
        logger,
        say: mock.fn(),
        sayStream: () => streamer,
        ...overrides,
      }),
    );
  }

  it('learns with the bot token only', async (t) => {
    const model = fakeModel(t, (callNumber) =>
      callNumber === 1
        ? toolCallReply('create_runbook', {
            markdown: '# Steps\n1. Rotate the signing secret\n2. Redeploy',
            topic: 'Deploys',
          })
        : textReply('Added the steps to [Runbook: Deploys](https://example.com/F123).'),
    );

    await handle({
      channel_type: 'channel',
      text: 'Fixed it: rotate the signing secret, then redeploy',
      thread_ts: '1700000000.000100',
      ts: '1700000000.000200',
    });

    const learnInput = JSON.stringify(model.inputs[0]);
    assert.ok(learnInput.includes('Learn from this channel message'));
    assert.ok(learnInput.includes('rotate the signing secret'));
    assert.strictEqual(mcp.tokens.length, 0);
    assert.ok(!toolNames(model).includes('update_soul'));
    assert.ok(!toolNames(model).includes('add_emoji_reaction'));
    assert.ok(instructions(model).includes('<@U123>'));
    assert.ok(instructions(model).includes('The requester is not your owner.'));
    assert.ok(instructions(model).includes('Your reply is not private'));
    assert.strictEqual(client.canvases.create.mock.calls[0].arguments[0].channel_id, 'C123');
    assert.deepStrictEqual(client.chat.postEphemeral.mock.calls[0].arguments[0], {
      channel: 'C123',
      markdown_text: 'Added the steps to [Runbook: Deploys](https://example.com/F123).',
      thread_ts: '1700000000.000100',
      user: 'U123',
    });
  });

  it('never resumes or stores history while learning', async (t) => {
    await conversationStore.setHistory('C123', 't1', 'U123', [{ role: 'user', content: 'earlier question' }]);
    const model = fakeModel(t, () => textReply('Nothing to keep.'));

    await handle({ channel_type: 'channel', text: 'Fixed it', ts: 't1' });

    assert.strictEqual(model.inputs.length, 1);
    assert.ok(JSON.stringify(model.inputs[0]).includes('Learn from'));
    assert.ok(!JSON.stringify(model.inputs[0]).includes('earlier question'));
    assert.deepStrictEqual(await conversationStore.getHistory('C123', 't1', 'U123'), [
      { role: 'user', content: 'earlier question' },
    ]);
  });

  it('stays quiet when no runbook changed', async (t) => {
    const model = fakeModel(t, () => textReply('Nothing to keep.'));

    await handle({
      channel_type: 'group',
      text: 'Lunch at noon?',
      ts: '1700000000.000100',
    });

    assert.strictEqual(model.inputs.length, 1);
    assert.strictEqual(client.chat.postEphemeral.mock.callCount(), 0);
  });

  it('learns from broadcast thread replies', async (t) => {
    const model = fakeModel(t, () => textReply('Nothing to keep.'));

    await handle({
      channel_type: 'channel',
      subtype: 'thread_broadcast',
      text: 'Fixed: restarting the worker cleared the queue',
      thread_ts: '1700000000.000100',
      ts: '1700000000.000200',
    });

    assert.strictEqual(model.inputs.length, 1);
  });

  it('logs learning errors', async (t) => {
    fakeModel(t, () => {
      throw new Error('test exception');
    });

    await handle({
      channel_type: 'channel',
      text: 'Fixed it: rotate the signing secret',
      ts: '1700000000.000100',
    });

    assert.strictEqual(logger.error.mock.calls[0].arguments[1].message, 'test exception');
  });

  it('learns with the bot token without a user token', async (t) => {
    context.userToken = undefined;
    fakeModel(t, (callNumber) =>
      callNumber === 1
        ? toolCallReply('create_runbook', { topic: 'Deploys', markdown: '# Steps\n1. Rotate the signing secret' })
        : textReply('Added the steps to [Runbook: Deploys](https://example.com/F123).'),
    );

    await handle({
      channel_type: 'channel',
      text: 'Fixed it: rotate the signing secret',
      ts: '1700000000.000100',
    });

    assert.strictEqual(mcp.tokens.length, 0);
    assert.strictEqual(client.chat.postEphemeral.mock.callCount(), 1);
  });

  it('does not learn from edits or bots', async (t) => {
    const model = fakeModel(t, () => textReply('Nothing to keep.'));

    await handle({
      channel_type: 'channel',
      subtype: 'message_changed',
      ts: '1700000000.000100',
    });
    await handle({
      bot_id: 'B123',
      channel_type: 'channel',
      text: 'Added the steps to the runbook.',
      ts: '1700000000.000200',
    });

    assert.strictEqual(model.inputs.length, 0);
  });

  it('does not learn from DMs', async (t) => {
    const model = fakeModel(t, () => textReply('Thanks!'));

    await handle({ channel_type: 'im', text: 'Thanks!', ts: '1700000000.000100' });

    for (const input of model.inputs) {
      assert.ok(!JSON.stringify(input).includes('Learn from'));
    }
  });

  it("uses the requester's token privately in a DM", async (t) => {
    const model = fakeModel(t, () => textReply("Here's what's new."));

    await handle({ channel_type: 'im', text: "What's new?", ts: '1700000000.000100' });

    assert.strictEqual(mcp.tokens.length, 1);
    assert.strictEqual(`Bearer ${mcp.tokens[0]}`, 'Bearer xoxp-123');
    assert.ok(instructions(model).includes('Your reply is private'));
    assert.ok(await conversationStore.getHistory('C123', '1700000000.000100', 'U123'));
    assert.deepStrictEqual(client.agents.sessions.setStatus.mock.calls[0].arguments[0], {
      channel_id: 'C123',
      thread_ts: '1700000000.000100',
      status: 'processing',
    });
  });

  it("keeps the owner's history out of a teammate's reply in an engaged thread", async (t) => {
    withOwner(t, 'U0WNER');
    await conversationStore.setHistory('C123', 't1', 'U0WNER', [{ role: 'user', content: 'owner secret' }]);
    const model = fakeModel(t, () => textReply('No update yet.'));

    await handle({ channel_type: 'channel', text: 'Any update?', thread_ts: 't1', ts: 't2' });

    assert.strictEqual(model.inputs.length, 1);
    assert.deepStrictEqual(model.inputs[0], [{ role: 'user', content: 'Any update?' }]);
    assert.ok(!JSON.stringify(model.inputs[0]).includes('owner secret'));
    assert.strictEqual(mcp.tokens.length, 0);
    assert.ok(instructions(model).includes('<@U123>'));
    assert.ok(instructions(model).includes('The requester is not your owner.'));
    assert.ok(instructions(model).includes('Your reply is not private'));
  });

  it('ignores thread replies when the thread is not engaged', async (t) => {
    const model = fakeModel(t, () => textReply('Nothing to keep.'));

    await handle({ channel_type: 'channel', text: 'Any update?', thread_ts: 't1', ts: 't2' });

    assert.strictEqual(model.inputs.length, 1);
    assert.ok(JSON.stringify(model.inputs[0]).includes('Learn from'));
  });

  it("uses no token for the owner's reply in an engaged thread", async (t) => {
    withOwner(t, 'U123');
    await conversationStore.setHistory('C123', 't1', 'U123', []);
    const model = fakeModel(t, () => textReply('No update yet.'));

    await handle({ channel_type: 'channel', text: 'Any update?', thread_ts: 't1', ts: 't2' });

    assert.strictEqual(model.inputs.length, 1);
    assert.strictEqual(mcp.tokens.length, 0);
    assert.ok(!toolNames(model).includes('update_soul'));
    assert.ok(instructions(model).includes('The requester is your owner.'));
    assert.ok(instructions(model).includes('Your reply is not private'));
  });

  it("treats the owner's 'Brief me' DM as a normal DM", async (t) => {
    withOwner(t, 'U123');
    const model = fakeModel(t, () => textReply('Here you go.'));

    await handle({ channel_type: 'im', text: 'Brief me', ts: '1700000000.000100' });

    assert.deepStrictEqual(
      toolNames(model).filter((name) => name.startsWith('slack_')),
      ['slack_create_canvas', 'slack_read_canvas', 'slack_search_public_and_private', 'slack_update_canvas'],
    );
    assert.ok(toolNames(model).includes('update_soul'));
    assert.ok(instructions(model).includes('The requester is your owner.'));
    assert.ok(instructions(model).includes('Your reply is private'));
  });

  it('leaves replies that mention the agent to app_mention', async (t) => {
    await conversationStore.setHistory('C123', 't1', 'U123', []);
    const model = fakeModel(t, () => textReply('Nothing to keep.'));

    await handle({ channel_type: 'channel', text: '<@UB0T> any update?', thread_ts: 't1', ts: 't2' });

    assert.strictEqual(model.inputs.length, 0);
    assert.strictEqual(streamer.append.mock.callCount(), 0);
  });

  it('does not learn from a message that mentions the agent', async (t) => {
    const model = fakeModel(t, () => textReply('Nothing to keep.'));

    await handle({ channel_type: 'channel', text: '<@UB0T> how do I rotate the secret?', ts: '1700000000.000100' });

    assert.strictEqual(model.inputs.length, 0);
    assert.strictEqual(client.chat.postEphemeral.mock.callCount(), 0);
  });

  it('logs a failed bot user lookup', async (t) => {
    context = { botToken: 'xoxb-failing', userId: 'U123' };
    client.auth = {
      test: mock.fn(async () => {
        throw new Error('auth failed');
      }),
    };
    const model = fakeModel(t, () => textReply('Nothing to keep.'));

    await handle({ channel_type: 'channel', text: 'Fixed it', ts: '1700000000.000100' });

    assert.strictEqual(model.inputs.length, 0);
    assert.strictEqual(logger.error.mock.calls[0].arguments[1].message, 'auth failed');
  });

  it('looks up the bot user once when the context has none', async (t) => {
    context = { botToken: 'xoxb-fallback', userId: 'U123' };
    client.auth = { test: mock.fn(async () => ({ ok: true, user_id: 'UB0T' })) };
    await conversationStore.setHistory('C123', 't1', 'U123', []);
    const model = fakeModel(t, () => textReply('Nothing to keep.'));

    await handle({ channel_type: 'channel', text: '<@UB0T> any update?', thread_ts: 't1', ts: 't2' });
    await handle({ channel_type: 'channel', text: '<@UB0T> still there?', thread_ts: 't1', ts: 't3' });

    assert.strictEqual(client.auth.test.mock.callCount(), 1);
    assert.strictEqual(model.inputs.length, 0);
    assert.strictEqual(streamer.append.mock.callCount(), 0);
  });

  it('still replies to DMs that mention the agent', async (t) => {
    const model = fakeModel(t, () => textReply('Hi.'));

    await handle({ channel_type: 'im', text: '<@UB0T> hello', ts: '1700000000.000100' });

    assert.strictEqual(model.inputs.length, 1);
    assert.strictEqual(streamer.append.mock.callCount(), 1);
  });

  it('does not learn from a reply in an engaged thread', async (t) => {
    await conversationStore.setHistory('C123', 't1', 'U123', []);
    const model = fakeModel(t, () => textReply('No update yet.'));

    await handle({ channel_type: 'channel', text: 'Any update?', thread_ts: 't1', ts: 't2' });

    assert.strictEqual(model.inputs.length, 1);
    assert.ok(!JSON.stringify(model.inputs[0]).includes('Learn from'));
    assert.strictEqual(streamer.append.mock.callCount(), 1);
  });

  it('replies to a DM that shares a file', async (t) => {
    const model = fakeModel(t, () => textReply('Got the file.'));

    await handle({ channel_type: 'im', subtype: 'file_share', ts: '1700000000.000100' });

    assert.strictEqual(model.inputs.length, 1);
    assert.strictEqual(streamer.append.mock.callCount(), 1);
  });

  it('replies to a broadcast reply in an engaged thread', async (t) => {
    await conversationStore.setHistory('C123', 't1', 'U123', []);
    const model = fakeModel(t, () => textReply('No update yet.'));

    await handle({
      channel_type: 'channel',
      subtype: 'thread_broadcast',
      text: 'Any update?',
      thread_ts: 't1',
      ts: 't2',
    });

    assert.strictEqual(model.inputs.length, 1);
    assert.ok(JSON.stringify(model.inputs[0]).includes('Any update?'));
    assert.ok(!JSON.stringify(model.inputs[0]).includes('Learn from'));
    assert.strictEqual(streamer.append.mock.callCount(), 1);
  });

  it('does not reply to edits in a DM', async (t) => {
    const model = fakeModel(t, () => textReply('Hi.'));

    await handle({ channel_type: 'im', subtype: 'message_changed', ts: '1700000000.000100' });

    assert.strictEqual(model.inputs.length, 0);
    assert.strictEqual(streamer.append.mock.callCount(), 0);
  });

  it('warns and leaves processing when a DM reply fails', async (t) => {
    fakeModel(t, () => {
      throw new Error('boom');
    });
    const say = mock.fn(async () => {});

    await handle({ channel_type: 'im', text: "What's new?", ts: '1700000000.000100' }, { say });

    assert.strictEqual(say.mock.calls[0].arguments[0].text, ERROR_REPLY);
    assert.deepStrictEqual(
      client.agents.sessions.setStatus.mock.calls.map((call) => call.arguments[0].status),
      ['processing', 'active'],
    );
  });

  describe('after the stop button', () => {
    it('posts nothing and saves no history once the model rejects the aborted run', async (t) => {
      await stopStore.stop('D123', '1.0', '3.0');
      fakeModel(t, (_callNumber, options) => unlessAborted(options, textReply('Done.')));
      const sayMock = mock.fn(async () => {});
      const sayStream = mock.fn(() => streamer);

      await handle(
        { channel: 'D123', channel_type: 'im', text: 'rotate the secret', ts: '1.0' },
        { say: sayMock, sayStream },
      );

      assert.strictEqual(sayMock.mock.callCount(), 0);
      assert.strictEqual(sayStream.mock.callCount(), 0);
      assert.strictEqual(logger.error.mock.callCount(), 0);
      assert.strictEqual(await conversationStore.getHistory('D123', '1.0', 'U123'), null);
    });

    it('posts nothing and saves no history when the stop lands after the run finishes', async (t) => {
      fakeModel(t, () => textReply('Done.'));
      client.agents.sessions.setStatus = mock.fn(async ({ status }) => {
        if (status === 'processing') await stopStore.stop('D123', '1.0', '3.0');
      });
      const sayMock = mock.fn(async () => {});
      const sayStream = mock.fn(() => streamer);

      await handle(
        { channel: 'D123', channel_type: 'im', text: 'rotate the secret', ts: '1.0' },
        { say: sayMock, sayStream },
      );

      assert.strictEqual(sayMock.mock.callCount(), 0);
      assert.strictEqual(sayStream.mock.callCount(), 0);
      assert.strictEqual(await conversationStore.getHistory('D123', '1.0', 'U123'), null);
    });
  });

  it('logs a failed history save without warning under the answer', async (t) => {
    fakeModel(t, () => textReply('Done.'));
    t.mock.method(conversationStore, 'setHistory', async () => {
      throw new Error('cache down');
    });
    const sayMock = mock.fn(async () => {});

    await handle({ channel: 'D123', channel_type: 'im', text: 'hi', ts: '1.0' }, { say: sayMock });

    assert.strictEqual(streamer.stop.mock.callCount(), 1);
    assert.strictEqual(sayMock.mock.callCount(), 0);
    assert.strictEqual(logger.error.mock.calls[0].arguments[0], 'Failed to save the conversation history:');
    assert.strictEqual(logger.error.mock.calls[0].arguments[1].message, 'cache down');
  });
});
