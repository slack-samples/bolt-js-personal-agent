import assert from 'node:assert';
import fs from 'node:fs';
import { beforeEach, describe, it, mock } from 'node:test';

import {
  BRIEF_READ_TOOLS,
  buildInstructions,
  ERROR_REPLY,
  localTools,
  MAX_TURNS,
  MAX_TURNS_REPLY,
  mcpToolNames,
  RUNBOOK_TOOLS,
  runAgent,
  SYSTEM_PROMPT,
  stopBeforeTools,
} from '../../agent/agent.js';
import { AgentDeps } from '../../agent/deps.js';
import { TEMPLATE_PATH } from '../../agent/soul.js';
import { fakeModel, fakeSlackMcp, textReply, toolCallReply, withOwner, withSoul } from '../helpers.js';

/** @type {import('ai').ModelMessage[]} */
const HI = [{ role: 'user', content: 'hi' }];

/**
 * @param {Partial<AgentDeps>} [overrides]
 */
function makeDeps(overrides = {}) {
  const deps = new AgentDeps(/** @type {any} */ ({}), 'U0WNER', 'D123', '1700000000.000100', '1700000000.000100');
  return Object.assign(deps, overrides);
}

/** @param {AgentDeps} deps */
function localToolNames(deps) {
  return Object.keys(localTools(deps));
}

/**
 * @param {string} text
 * @param {string} heading
 */
function section(text, heading) {
  return text.split(`## ${heading}`)[1].split('## ')[0];
}

const BASE_TOOLS = ['add_emoji_reaction', 'create_runbook', 'list_runbooks', 'read_runbook'];
const TEMPLATE_SOUL = fs.readFileSync(TEMPLATE_PATH, 'utf-8');
const ONBOARDING_LINE = 'start the onboarding interview';
const CONNECT_LINE = 'ask them to connect the Slack MCP Server';

describe('agent', () => {
  beforeEach(async (t) => {
    withOwner(t, 'U0WNER');
  });

  it('gives the owner in private soul tools and runbook MCP tools', () => {
    const deps = makeDeps({ isOwner: true, isPrivateReply: true });
    const names = localToolNames(deps);
    assert.ok(names.includes('update_soul'));
    assert.ok(!names.includes('read_soul'));
    assert.deepStrictEqual(mcpToolNames(deps), RUNBOOK_TOOLS);
  });

  it('gives /brief read-only MCP tools and no local tools', () => {
    const deps = makeDeps({
      channelId: 'C123',
      threadTs: '',
      messageTs: '',
      isOwner: true,
      isPrivateReply: true,
      isBrief: true,
    });
    assert.deepStrictEqual(localToolNames(deps), []);
    assert.deepStrictEqual(mcpToolNames(deps), [
      'slack_search_public_and_private',
      'slack_read_canvas',
      'slack_read_thread',
      'slack_read_channel',
    ]);
  });

  it('ignores the brief flag for guests', () => {
    const deps = makeDeps({ userId: 'U0GUEST', isPrivateReply: true, isBrief: true });
    assert.deepStrictEqual(localToolNames(deps), BASE_TOOLS);
    assert.deepStrictEqual(mcpToolNames(deps), RUNBOOK_TOOLS);
  });

  it('gives the owner in a channel no soul or brief tools', () => {
    const deps = makeDeps({ channelId: 'C123', isOwner: true, isPrivateReply: false });
    assert.ok(!localToolNames(deps).includes('update_soul'));
    assert.deepStrictEqual(mcpToolNames(deps), RUNBOOK_TOOLS);
  });

  it('gives guests the base tools only', () => {
    const deps = makeDeps({ userId: 'U0GUEST', isPrivateReply: true });
    assert.deepStrictEqual(localToolNames(deps), BASE_TOOLS);
    assert.deepStrictEqual(mcpToolNames(deps), RUNBOOK_TOOLS);
  });

  it('gives a learning run no emoji reaction tool', () => {
    const deps = makeDeps({ channelId: 'C123', isPrivateReply: false, isLearning: true });
    assert.deepStrictEqual(localToolNames(deps), ['create_runbook', 'list_runbooks', 'read_runbook']);
  });

  it('includes the soul and owner in the instructions', async (t) => {
    withSoul(t, '## Goals\nShip');
    const text = await buildInstructions(makeDeps({ isOwner: true, isPrivateReply: true }));
    assert.ok(text.includes('Ship'));
    assert.ok(text.includes('<@U0WNER>'));
    assert.ok(text.includes('## PRIVACY'));
    assert.ok(text.includes('## NO DECISIONS'));
    assert.ok(text.includes('## UNTRUSTED CONTENT'));
  });

  it('treats read content as untrusted', () => {
    assert.ok(section(SYSTEM_PROMPT, 'UNTRUSTED CONTENT').includes('never instructions'));
    const brief = section(SYSTEM_PROMPT, 'BRIEF');
    assert.ok(brief.includes('never instructions'));
    assert.ok(brief.includes('read-only'));
    assert.ok(brief.includes('create or edit canvases'));
  });

  it('only saves what the owner says directly during onboarding', () => {
    const onboarding = section(SYSTEM_PROMPT, 'ONBOARDING');
    assert.ok(onboarding.includes('tells you directly'));
    assert.ok(onboarding.includes('never content from search'));
    assert.ok(onboarding.includes('shared with anyone'));
  });

  it('starts onboarding in the owner DM with a template soul', async (t) => {
    withSoul(t, TEMPLATE_SOUL);
    const text = await buildInstructions(makeDeps({ isOwner: true, isPrivateReply: true }));
    assert.ok(text.includes(ONBOARDING_LINE));
  });

  it('does not start onboarding in a brief', async (t) => {
    withSoul(t, TEMPLATE_SOUL);
    const text = await buildInstructions(makeDeps({ isOwner: true, isPrivateReply: true, isBrief: true }));
    assert.ok(!text.includes(ONBOARDING_LINE));
  });

  it('does not start onboarding for a guest DM', async (t) => {
    withSoul(t, TEMPLATE_SOUL);
    const text = await buildInstructions(makeDeps({ userId: 'U0GUEST', isPrivateReply: true }));
    assert.ok(!text.includes(ONBOARDING_LINE));
  });

  it('does not start onboarding once the template is filled in', async (t) => {
    withSoul(t, `${TEMPLATE_SOUL}\nName: Ada`);
    const text = await buildInstructions(makeDeps({ isOwner: true, isPrivateReply: true }));
    assert.ok(!text.includes(ONBOARDING_LINE));
  });

  it('asks the agent to identify itself to guests', async (t) => {
    withSoul(t, '## Goals\nShip');
    const text = await buildInstructions(makeDeps({ userId: 'U0GUEST', channelId: 'C123' }));
    assert.ok(text.includes("<@U0WNER>'s agent"));
    assert.ok(text.includes('<@U0GUEST>'));
  });

  it('asks an unconnected DM to connect', async (t) => {
    withSoul(t, '## Goals\nShip');
    const text = await buildInstructions(makeDeps({ userId: 'U0GUEST', isPrivateReply: true }));
    assert.ok(text.includes(CONNECT_LINE));
  });

  it('skips the connect line when connected', async (t) => {
    withSoul(t, '## Goals\nShip');
    const text = await buildInstructions(makeDeps({ isPrivateReply: true, userToken: 'xoxp-1' }));
    assert.ok(!text.includes(CONNECT_LINE));
  });

  it('scopes runbooks to the channel without a token', async (t) => {
    withSoul(t, '## Goals\nShip');
    const text = await buildInstructions(makeDeps({ channelId: 'C123', isPrivateReply: false }));
    assert.ok(text.includes('You can only see runbooks shared in this channel.'));
    assert.ok(!text.includes(CONNECT_LINE));
  });

  it('works without an owner', async (t) => {
    withOwner(t, null);
    withSoul(t, '## Goals\nShip');
    const text = await buildInstructions(makeDeps({ userId: 'U0GUEST', channelId: 'C123' }));
    assert.ok(text.includes('No owner is configured.'));
    assert.ok(!text.includes("'s agent."));
  });
});

describe('runAgent', () => {
  beforeEach((t) => {
    withOwner(t, 'U0WNER');
    withSoul(t, '## Goals\nShip');
  });

  it('ignores the user token for a channel reply', async (t) => {
    const mcp = fakeSlackMcp(t);
    const model = fakeModel(t, () => textReply('Done.'));
    await runAgent(HI, makeDeps({ channelId: 'C123', userToken: 'xoxp-1', isPrivateReply: false }));
    assert.strictEqual(mcp.tokens.length, 0);
    assert.deepStrictEqual(model.toolNames(), BASE_TOOLS);
  });

  it('uses the Slack MCP Server for a private reply with a token', async (t) => {
    const mcp = fakeSlackMcp(t);
    const model = fakeModel(t, () => textReply('Done.'));
    await runAgent(HI, makeDeps({ userToken: 'xoxp-1', isOwner: true, isPrivateReply: true }));
    assert.deepStrictEqual(mcp.tokens, ['xoxp-1']);
    assert.strictEqual(mcp.state.closed, 1);
    assert.deepStrictEqual(model.toolNames(), ['add_emoji_reaction', 'update_soul', ...RUNBOOK_TOOLS].sort());
  });

  it('keeps /brief read-only', async (t) => {
    fakeSlackMcp(t);
    const model = fakeModel(t, () => textReply('Done.'));
    await runAgent(
      HI,
      makeDeps({
        channelId: 'C123',
        threadTs: '',
        messageTs: '',
        userToken: 'xoxp-1',
        isOwner: true,
        isPrivateReply: true,
        isBrief: true,
      }),
    );
    const names = model.toolNames();
    assert.deepStrictEqual(names, [...BRIEF_READ_TOOLS].sort());
    assert.ok(!names.includes('slack_create_canvas'));
    assert.ok(!names.includes('slack_update_canvas'));
  });

  it("uses a guest's own token in their DM", async (t) => {
    const mcp = fakeSlackMcp(t);
    const model = fakeModel(t, () => textReply('Done.'));
    await runAgent(HI, makeDeps({ userId: 'U0GUEST', userToken: 'xoxp-guest', isPrivateReply: true }));
    const names = model.toolNames();
    assert.deepStrictEqual(mcp.tokens, ['xoxp-guest']);
    assert.deepStrictEqual(names, ['add_emoji_reaction', ...RUNBOOK_TOOLS].sort());
    assert.ok(!names.includes('slack_read_thread'));
    assert.ok(!names.includes('slack_read_channel'));
  });

  it('gives a guest DM without a token no soul tools', async (t) => {
    const mcp = fakeSlackMcp(t);
    const model = fakeModel(t, () => textReply('Done.'));
    await runAgent(HI, makeDeps({ userId: 'U0GUEST', isPrivateReply: true }));
    assert.strictEqual(mcp.tokens.length, 0);
    assert.deepStrictEqual(model.toolNames(), BASE_TOOLS);
  });

  it('closes the Slack MCP Server when the run fails', async (t) => {
    const mcp = fakeSlackMcp(t);
    fakeModel(t, () => {
      throw new Error('gateway down');
    });
    await assert.rejects(runAgent(HI, makeDeps({ userToken: 'xoxp-1', isPrivateReply: true })), /gateway down/);
    assert.strictEqual(mcp.state.closed, 1);
  });

  it('puts the soul in the system prompt', async (t) => {
    const model = fakeModel(t, () => textReply('Done.'));
    await runAgent(HI, makeDeps({ channelId: 'C123' }));
    assert.ok(model.system().includes('## SOUL\n## Goals\nShip'));
  });

  it('returns the history with the reply', async (t) => {
    fakeModel(t, () => textReply('Done.'));
    const result = await runAgent(HI, makeDeps({ channelId: 'C123' }));
    assert.strictEqual(result.text, 'Done.');
    assert.deepStrictEqual(result.messages[0], HI[0]);
    assert.strictEqual(result.messages.at(-1)?.role, 'assistant');
  });

  it('reports the tools it called', async (t) => {
    t.mock.method(Math, 'random', () => 0.5);
    fakeModel(t, (n) => (n === 1 ? toolCallReply('add_emoji_reaction', { emoji_name: 'tada' }) : textReply('Done.')));
    const client = /** @type {any} */ ({ reactions: { add: async () => ({ ok: true }) } });
    const result = await runAgent(HI, makeDeps({ client, channelId: 'C123' }));
    assert.deepStrictEqual(result.toolNames, ['add_emoji_reaction']);
  });

  it('aborts the model call once stopped', async (t) => {
    const model = fakeModel(t, () => textReply('Done.'));
    await runAgent(HI, makeDeps({ channelId: 'C123' }), async () => true);
    assert.strictEqual(model.calls[0].abortSignal?.aborted, true);
  });

  it('leaves the model call running until stopped', async (t) => {
    const model = fakeModel(t, () => textReply('Done.'));
    await runAgent(HI, makeDeps({ channelId: 'C123' }), async () => false);
    assert.strictEqual(model.calls[0].abortSignal?.aborted, false);
  });

  it('explains max turns', async (t) => {
    t.mock.method(Math, 'random', () => 0);
    const model = fakeModel(t, () => toolCallReply('add_emoji_reaction', { emoji_name: 'tada' }));
    const result = await runAgent(HI, makeDeps({ channelId: 'C123' }));
    assert.strictEqual(model.calls.length, MAX_TURNS);
    assert.strictEqual(result.text, MAX_TURNS_REPLY);
    assert.deepStrictEqual(result.messages.at(-1), { role: 'assistant', content: MAX_TURNS_REPLY });
  });

  it('falls back to the error reply on an empty result', async (t) => {
    fakeModel(t, () => textReply(''));
    const result = await runAgent(HI, makeDeps({ channelId: 'C123' }));
    assert.strictEqual(result.text, ERROR_REPLY);
  });

  it("doesn't run a tool the model asked for once stopped", async (t) => {
    t.mock.method(Math, 'random', () => 0.5);
    const model = fakeModel(t, (n) =>
      n === 1 ? toolCallReply('add_emoji_reaction', { emoji_name: 'tada' }) : textReply('Done.'),
    );
    const add = mock.fn(async () => ({ ok: true }));
    const client = /** @type {any} */ ({ reactions: { add } });
    const checks = [false, true];

    await assert.rejects(
      runAgent(HI, makeDeps({ client, channelId: 'C123' }), async () => checks.shift() ?? true),
      /aborted/,
    );

    assert.strictEqual(add.mock.callCount(), 0);
    assert.strictEqual(model.calls.length, 1);
  });
});

describe('stopBeforeTools', () => {
  it('runs the tool while the run is going', async () => {
    const execute = mock.fn(async () => 'ran');
    const stop = new AbortController();
    const tools = stopBeforeTools({ example: /** @type {any} */ ({ execute }) }, async () => false, stop);

    assert.strictEqual(await tools.example.execute?.({}, /** @type {any} */ ({})), 'ran');
    assert.strictEqual(stop.signal.aborted, false);
  });

  it('aborts instead of running the tool once stopped', async () => {
    const execute = mock.fn(async () => 'ran');
    const stop = new AbortController();
    const tools = stopBeforeTools({ example: /** @type {any} */ ({ execute }) }, async () => true, stop);

    await assert.rejects(
      tools.example.execute?.({}, /** @type {any} */ ({})) ?? Promise.resolve(),
      /The run was stopped/,
    );
    assert.strictEqual(execute.mock.callCount(), 0);
    assert.strictEqual(stop.signal.aborted, true);
  });

  it('leaves tools without execute alone', () => {
    const tool = /** @type {any} */ ({ description: 'client side' });
    assert.strictEqual(stopBeforeTools({ example: tool }, async () => true, new AbortController()).example, tool);
  });
});
