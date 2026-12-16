import assert from 'node:assert';
import { beforeEach, describe, it, mock } from 'node:test';

import { assistant, setTracingDisabled, user } from '@openai/agents';

import { ERROR_REPLY } from '../../../agent/index.js';
import { handleAppMentioned, MENTION_GREETING } from '../../../listeners/events/app-mentioned.js';
import { conversationStore } from '../../../thread-context/index.js';
import { instructions, say, scripted, toolNames } from '../../fake-model.js';
import { fakeSlackMcp, withOwner } from '../../helpers.js';

setTracingDisabled(true);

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
  beforeEach(() => {
    conversationStore._store.clear();
  });

  it('runs the agent without a user token', async (t) => {
    const model = scripted(t, () => say("Here's the runbook."));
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
    const model = scripted(t, () => say("Here's the runbook."));

    await mention(
      { botUserId: 'B123', userId: 'U123', userToken: 'xoxp-123' },
      { text: '<@B123> summarize', ts: '1700000000.000100' },
    );

    assert.strictEqual(mcp.servers.length, 0);
    assert.ok(!toolNames(model).includes('update_soul'));
    assert.ok(instructions(model).includes('The requester is your owner.'));
    assert.ok(instructions(model).includes('Your reply is not private'));
  });

  it("resumes only the requester's history", async (t) => {
    withOwner(t, 'U0WNER');
    conversationStore.setHistory('C123', 't1', 'U0WNER', [{ role: 'user', content: 'owner secret' }]);
    const model = scripted(t, () => say("Here's the runbook."));

    await mention({ botUserId: 'B123', userId: 'U123' }, { text: '<@B123> any update?', thread_ts: 't1', ts: 't2' });

    assert.deepStrictEqual(model.inputs[0], [{ type: 'message', role: 'user', content: 'any update?' }]);
    assert.ok(conversationStore.getHistory('C123', 't1', 'U123'));
    assert.deepStrictEqual(conversationStore.getHistory('C123', 't1', 'U0WNER'), [
      { role: 'user', content: 'owner secret' },
    ]);
  });

  it('ignores mentions from bots', async (t) => {
    const model = scripted(t, () => say('Hi.'));

    const streamer = await mention(
      { userId: 'U123' },
      { bot_id: 'B456', text: '<@B123> hello', ts: '1700000000.000100' },
    );

    assert.strictEqual(model.inputs.length, 0);
    assert.strictEqual(streamer.append.mock.callCount(), 0);
  });

  it("strips only the agent's own mention", async (t) => {
    const model = scripted(t, () => say('Asking now.'));

    await mention(
      { botUserId: 'B123', userId: 'U123' },
      { text: '<@B123> ask <@U456> about X', ts: '1700000000.000100' },
    );

    assert.deepStrictEqual(model.inputs[0], [{ type: 'message', role: 'user', content: 'ask <@U456> about X' }]);
  });

  it('warns and leaves processing when the agent fails', async (t) => {
    scripted(t, () => {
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

  it('saves a bare mention and the greeting as history', async (t) => {
    const model = scripted(t, () => say('Hi.'));
    const sayFn = mock.fn(async () => {});
    await handleAppMentioned(
      /** @type {any} */ ({
        client: { agents: { sessions: { setStatus: mock.fn(async () => {}) } } },
        context: { botUserId: 'B123', userId: 'U123' },
        event: { channel: 'C123', text: '<@B123>', thread_ts: 't1', ts: 't2' },
        logger: { error: mock.fn() },
        say: sayFn,
        sayStream: () => ({ append: mock.fn(async () => {}), stop: mock.fn(async () => {}) }),
      }),
    );

    assert.deepStrictEqual(sayFn.mock.calls[0].arguments[0], { text: MENTION_GREETING, thread_ts: 't1' });
    assert.strictEqual(model.inputs.length, 0);
    assert.strictEqual(conversationStore.hasThread('C123', 't1'), true);
    assert.deepStrictEqual(conversationStore.getHistory('C123', 't1', 'U123'), [
      user('<@B123>'),
      assistant(MENTION_GREETING),
    ]);
  });
});
