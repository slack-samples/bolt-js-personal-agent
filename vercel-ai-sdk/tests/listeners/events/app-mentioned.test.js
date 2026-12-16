import assert from 'node:assert';
import { beforeEach, describe, it, mock } from 'node:test';

import { ERROR_REPLY } from '../../../agent/index.js';
import { handleAppMentioned, MENTION_GREETING } from '../../../listeners/events/app-mentioned.js';
import { conversationStore, stopStore } from '../../../thread-context/index.js';
import {
  fakeModel,
  fakeSlackMcp,
  freshStores,
  instructions,
  textReply,
  toolNames,
  unlessAborted,
  withOwner,
} from '../../helpers.js';

/**
 * @param {Record<string, any>} context
 * @param {Record<string, any>} event
 */
async function mention(context, event) {
  const streamer = {
    append: mock.fn(async () => {}),
    stop: mock.fn(async () => {}),
  };
  await handleAppMentioned(
    /** @type {any} */ ({
      client: { agents: { sessions: { setStatus: mock.fn(async () => {}) } } },
      context,
      event: { channel: 'C123', ...event },
      logger: { error: mock.fn() },
      say: mock.fn(),
      sayStream: () => streamer,
    }),
  );
  return streamer;
}

describe('handleAppMentioned', () => {
  beforeEach((t) => {
    freshStores(t);
  });

  it('runs the agent without a user token', async (t) => {
    const model = fakeModel(t, () => textReply("Here's the runbook."));
    const streamer = {
      append: mock.fn(async () => {}),
      stop: mock.fn(async () => {}),
    };

    await handleAppMentioned(
      /** @type {any} */ ({
        client: { agents: { sessions: { setStatus: mock.fn(async () => {}) } } },
        context: {
          botUserId: 'B123',
          userId: 'U123',
        },
        event: {
          channel: 'C123',
          text: '<@B123> is there a runbook for deploys?',
          ts: '1700000000.000100',
        },
        logger: { error: mock.fn() },
        say: mock.fn(),
        sayStream: () => streamer,
      }),
    );

    assert.ok(JSON.stringify(model.inputs[0]).includes('is there a runbook for deploys?'));
    assert.ok(!JSON.stringify(model.inputs[0]).includes('<@B123>'));
    assert.deepStrictEqual(streamer.append.mock.calls[0].arguments[0], {
      markdown_text: "Here's the runbook.",
    });
  });

  it('uses no token for the owner in a channel', async (t) => {
    withOwner(t, 'U123');
    const mcp = fakeSlackMcp(t);
    const model = fakeModel(t, () => textReply("Here's the runbook."));

    await mention(
      { botUserId: 'B123', userId: 'U123', userToken: 'xoxp-123' },
      { text: '<@B123> summarize', ts: '1700000000.000100' },
    );

    assert.strictEqual(mcp.tokens.length, 0);
    assert.ok(!toolNames(model).includes('update_soul'));
    assert.ok(instructions(model).includes('The requester is your owner.'));
    assert.ok(instructions(model).includes('Your reply is not private'));
  });

  it("resumes only the requester's history", async (t) => {
    withOwner(t, 'U0WNER');
    await conversationStore.setHistory('C123', 't1', 'U0WNER', [{ role: 'user', content: 'owner secret' }]);
    const model = fakeModel(t, () => textReply("Here's the runbook."));

    await mention({ botUserId: 'B123', userId: 'U123' }, { text: '<@B123> any update?', thread_ts: 't1', ts: 't2' });

    assert.deepStrictEqual(model.inputs[0], [{ role: 'user', content: 'any update?' }]);
    assert.ok(await conversationStore.getHistory('C123', 't1', 'U123'));
    assert.deepStrictEqual(await conversationStore.getHistory('C123', 't1', 'U0WNER'), [
      { role: 'user', content: 'owner secret' },
    ]);
  });

  it('ignores mentions from bots', async (t) => {
    const model = fakeModel(t, () => textReply('Hi.'));

    const streamer = await mention(
      { userId: 'U123' },
      { bot_id: 'B456', text: '<@B123> hello', ts: '1700000000.000100' },
    );

    assert.strictEqual(model.inputs.length, 0);
    assert.strictEqual(streamer.append.mock.callCount(), 0);
  });

  it("strips only the agent's own mention", async (t) => {
    const model = fakeModel(t, () => textReply('Asking now.'));

    await mention(
      { botUserId: 'B123', userId: 'U123' },
      { text: '<@B123> ask <@U456> about X', ts: '1700000000.000100' },
    );

    assert.deepStrictEqual(model.inputs[0], [{ role: 'user', content: 'ask <@U456> about X' }]);
  });

  it('warns and leaves processing when the agent fails', async (t) => {
    fakeModel(t, () => {
      throw new Error('boom');
    });
    const client = { agents: { sessions: { setStatus: mock.fn(async () => {}) } } };
    const say = mock.fn(async () => {});

    await handleAppMentioned(
      /** @type {any} */ ({
        client,
        context: { botUserId: 'B123', userId: 'U123' },
        event: { channel: 'C123', text: '<@B123> hello', ts: '1700000000.000100' },
        logger: { error: mock.fn() },
        say,
        sayStream: mock.fn(),
      }),
    );

    assert.strictEqual(say.mock.calls[0].arguments[0].text, ERROR_REPLY);
    assert.deepStrictEqual(
      client.agents.sessions.setStatus.mock.calls.map((call) => call.arguments[0].status),
      ['processing', 'active'],
    );
  });

  describe('after the stop button', () => {
    function stoppedMention() {
      const args = {
        client: { agents: { sessions: { setStatus: mock.fn(async () => {}) } } },
        context: { botUserId: 'B123', userId: 'U123' },
        event: { channel: 'C123', text: '<@B123> rotate the secret', thread_ts: 't1', ts: '2.0' },
        logger: { error: mock.fn() },
        say: mock.fn(async () => {}),
        sayStream: mock.fn(),
      };
      return args;
    }

    it('posts nothing and saves no history once the model rejects the aborted run', async (t) => {
      await stopStore.stop('C123', 't1', '3.0');
      fakeModel(t, (_callNumber, options) => unlessAborted(options, textReply('Done.')));
      const args = stoppedMention();

      await handleAppMentioned(/** @type {any} */ (args));

      assert.strictEqual(args.say.mock.callCount(), 0);
      assert.strictEqual(args.sayStream.mock.callCount(), 0);
      assert.strictEqual(args.logger.error.mock.callCount(), 0);
      assert.strictEqual(await conversationStore.getHistory('C123', 't1', 'U123'), null);
    });

    it('posts nothing and saves no history when the stop lands after the run finishes', async (t) => {
      fakeModel(t, () => textReply('Done.'));
      const args = stoppedMention();
      args.client.agents.sessions.setStatus = mock.fn(async ({ status }) => {
        if (status === 'processing') await stopStore.stop('C123', 't1', '3.0');
      });

      await handleAppMentioned(/** @type {any} */ (args));

      assert.strictEqual(args.say.mock.callCount(), 0);
      assert.strictEqual(args.sayStream.mock.callCount(), 0);
      assert.strictEqual(await conversationStore.getHistory('C123', 't1', 'U123'), null);
    });
  });

  it('logs a failed history save without warning under the answer', async (t) => {
    fakeModel(t, () => textReply('Done.'));
    t.mock.method(conversationStore, 'setHistory', async () => {
      throw new Error('cache down');
    });
    const say_ = mock.fn(async () => {});
    const logger = { error: mock.fn() };
    const streamer = { append: mock.fn(async () => {}), stop: mock.fn(async () => {}) };

    await handleAppMentioned(
      /** @type {any} */ ({
        client: { agents: { sessions: { setStatus: mock.fn(async () => {}) } } },
        context: { botUserId: 'B123', userId: 'U123' },
        event: { channel: 'C123', text: '<@B123> hi', ts: '1.0' },
        logger,
        say: say_,
        sayStream: () => streamer,
      }),
    );

    assert.strictEqual(streamer.stop.mock.callCount(), 1);
    assert.strictEqual(say_.mock.callCount(), 0);
    assert.strictEqual(logger.error.mock.calls[0].arguments[0], 'Failed to save the conversation history:');
    assert.strictEqual(logger.error.mock.calls[0].arguments[1].message, 'cache down');
  });

  it('saves a bare mention and the greeting as history', async (t) => {
    const model = fakeModel(t, () => textReply('Hi.'));
    const say = mock.fn(async () => {});
    await handleAppMentioned(
      /** @type {any} */ ({
        client: { agents: { sessions: { setStatus: mock.fn(async () => {}) } } },
        context: { botUserId: 'B123', userId: 'U123' },
        event: { channel: 'C123', text: '<@B123>', thread_ts: 't1', ts: 't2' },
        logger: { error: mock.fn() },
        say,
        sayStream: () => ({ append: mock.fn(async () => {}), stop: mock.fn(async () => {}) }),
      }),
    );

    assert.deepStrictEqual(say.mock.calls[0].arguments[0], { text: MENTION_GREETING, thread_ts: 't1' });
    assert.strictEqual(model.inputs.length, 0);
    assert.strictEqual(await conversationStore.hasAnyConversation('C123', 't1'), true);
    assert.deepStrictEqual(await conversationStore.getHistory('C123', 't1', 'U123'), [
      { role: 'user', content: '<@B123>' },
      { role: 'assistant', content: MENTION_GREETING },
    ]);
  });
});
