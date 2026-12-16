import assert from 'node:assert';
import { beforeEach, describe, it, mock } from 'node:test';

import { sdk } from '../../../agent/agent.js';
import { handleAppMentioned, MENTION_GREETING } from '../../../listeners/events/app-mentioned.js';
import { sessionStore } from '../../../thread-context/index.js';
import { answer, setEnv } from '../../helpers.js';

function makeStreamer() {
  return {
    append: mock.fn(async () => {}),
    stop: mock.fn(async () => {}),
  };
}

/**
 * @param {Record<string, any>} context
 * @param {Record<string, any>} event
 * @param {ReturnType<typeof makeStreamer>} [streamer]
 */
async function mention(context, event, streamer = makeStreamer()) {
  await handleAppMentioned(
    /** @type {any} */ ({
      client: { agents: { sessions: { setStatus: mock.fn(async () => {}) } } },
      context,
      event: { channel: 'C123', ...event },
      logger: { error: mock.fn() },
      say: mock.fn(async () => {}),
      sayStream: () => streamer,
    }),
  );
}

describe('handleAppMentioned', () => {
  beforeEach((t) => {
    sessionStore._store.clear();
    setEnv(/** @type {import('node:test').TestContext} */ (t), { OWNER_USER_ID: 'U0WNER' });
  });

  it('runs the agent without a user token', async (t) => {
    const query = t.mock.method(sdk, 'query', answer("Here's the runbook."));
    const streamer = makeStreamer();

    await mention(
      { botUserId: 'B123', userId: 'U123', userToken: undefined },
      { text: '<@B123> is there a runbook for deploys?', ts: '1700000000.000100' },
      streamer,
    );

    const { prompt, options } = query.mock.calls[0].arguments[0];
    assert.strictEqual(prompt, 'is there a runbook for deploys?');
    assert.deepStrictEqual(Object.keys(options.mcpServers), ['agent-tools']);
    assert.strictEqual(streamer.append.mock.callCount(), 1);
    assert.deepStrictEqual(streamer.append.mock.calls[0].arguments[0], { markdown_text: "Here's the runbook." });
  });

  it('uses no token for the owner in a channel', async (t) => {
    setEnv(t, { OWNER_USER_ID: 'U123' });
    const query = t.mock.method(sdk, 'query', answer("Here's the runbook."));

    await mention(
      { botUserId: 'B123', userId: 'U123', userToken: 'xoxp-123' },
      { text: '<@B123> summarize', ts: '1700000000.000100' },
    );

    const { options } = query.mock.calls[0].arguments[0];
    assert.ok(options.systemPrompt.includes('The requester is your owner.'));
    assert.ok(options.systemPrompt.includes('Your reply is not private'));
    assert.ok(!('slack-mcp' in options.mcpServers));
    assert.ok(!options.allowedTools.includes('mcp__agent-tools__update_soul'));
  });

  it("resumes only the requester's session", async (t) => {
    sessionStore.setSession('C123', 't1', 'U0WNER', 'owner-session');
    const query = t.mock.method(sdk, 'query', answer("Here's the runbook.", [], 'guest-session'));

    await mention(
      { botUserId: 'B123', userId: 'U123', userToken: undefined },
      { text: '<@B123> any update?', thread_ts: 't1', ts: 't2' },
    );

    assert.strictEqual(query.mock.calls[0].arguments[0].options.resume, undefined);
    assert.strictEqual(sessionStore.getSession('C123', 't1', 'U123'), 'guest-session');
    assert.strictEqual(sessionStore.getSession('C123', 't1', 'U0WNER'), 'owner-session');
  });

  it('ignores mentions from bots', async (t) => {
    const query = t.mock.method(sdk, 'query', answer('Hi.'));
    const streamer = makeStreamer();

    await mention(
      { botUserId: 'B123', userId: 'U123' },
      { bot_id: 'B456', text: '<@B123> hello', ts: '1700000000.000100' },
      streamer,
    );

    assert.strictEqual(query.mock.callCount(), 0);
    assert.strictEqual(streamer.append.mock.callCount(), 0);
  });

  it("strips only the agent's own mention", async (t) => {
    const query = t.mock.method(sdk, 'query', answer('Asking now.'));

    await mention(
      { botUserId: 'B123', userId: 'U123' },
      { text: '<@B123> ask <@U456> about X', ts: '1700000000.000100' },
    );

    assert.strictEqual(query.mock.calls[0].arguments[0].prompt, 'ask <@U456> about X');
  });

  it('warns and leaves processing when the agent fails', async (t) => {
    t.mock.method(sdk, 'query', () => {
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
        sayStream: () => makeStreamer(),
      }),
    );

    assert.strictEqual(say.mock.calls[0].arguments[0].text, ':warning: Something went wrong! (Error: boom)');
    assert.deepStrictEqual(
      client.agents.sessions.setStatus.mock.calls.map((call) => call.arguments[0].status),
      ['processing', 'active'],
    );
  });

  it('keeps the thread engaged after a bare mention', async (t) => {
    const query = t.mock.method(sdk, 'query', answer('Hi.'));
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
    assert.strictEqual(query.mock.callCount(), 0);
    assert.strictEqual(sessionStore.hasThread('C123', 't1'), true);
    assert.strictEqual(sessionStore.getSession('C123', 't1', 'U123'), null);
  });

  it('keeps an existing session after a bare mention', async (t) => {
    sessionStore.setSession('C123', 't1', 'U123', 'session-1');
    t.mock.method(sdk, 'query', answer('Hi.'));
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
    assert.strictEqual(sessionStore.getSession('C123', 't1', 'U123'), 'session-1');
  });
});
