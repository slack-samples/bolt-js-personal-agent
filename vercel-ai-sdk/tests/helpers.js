import { mock } from 'node:test';

import { tool } from 'ai';
import { MockLanguageModelV4, MockProviderV4 } from 'ai/test';
import { z } from 'zod';

import { MODEL } from '../agent/agent.js';
import { slackMcp } from '../agent/slack-mcp.js';
import { soulStore } from '../agent/soul.js';
import { conversationStore, stopStore } from '../thread-context/index.js';

/**
 * @param {string} error
 * @param {string} [detail]
 */
export function slackError(error, detail) {
  return Object.assign(new Error(error), {
    data: {
      detail,
      error,
      ok: false,
    },
  });
}

/**
 * Run an app tool directly with `deps` as its context.
 * @param {any} appTool
 * @param {import('../agent/deps.js').AgentDeps} deps
 * @param {Record<string, any>} [input]
 */
export async function invoke(appTool, deps, input = {}) {
  return await appTool.execute(input, { toolCallId: 'call_test', messages: [], context: { deps } });
}

/**
 * Set OWNER_USER_ID for this test, or unset it with null.
 * @param {import('node:test').TestContext} t
 * @param {string | null} ownerUserId
 */
export function withOwner(t, ownerUserId) {
  withEnv(t, { OWNER_USER_ID: ownerUserId });
}

/**
 * Set environment variables for this test, unsetting those given null.
 * @param {import('node:test').TestContext} t
 * @param {Record<string, string | null>} values
 */
export function withEnv(t, values) {
  const original = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === null) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });
}

/**
 * Make the soul store hold `soul` for this test, and record what gets saved.
 * @param {import('node:test').TestContext} t
 * @param {string | null} soul
 */
export function withSoul(t, soul) {
  /** @type {string[]} */
  const saved = [];
  const load = mock.method(soulStore, 'load', async () => saved.at(-1) ?? soul);
  const save = mock.method(soulStore, 'save', async (/** @type {string} */ markdown) => {
    saved.push(markdown);
  });
  t.after(() => {
    load.mock.restore();
    save.mock.restore();
  });
  return saved;
}

let ids = 0;

/**
 * A model response that calls the tool `name` with `input`.
 * @param {string} name
 * @param {Record<string, any>} input
 * @returns {import('@ai-sdk/provider').LanguageModelV4GenerateResult}
 */
export function call(name, input) {
  return {
    content: [{ type: 'tool-call', toolCallId: `call_${ids++}`, toolName: name, input: JSON.stringify(input) }],
    finishReason: { unified: 'tool-calls', raw: 'tool_use' },
    usage: usage(),
    warnings: [],
  };
}

/**
 * A model response that ends the turn with `text`.
 * @param {string} text
 * @returns {import('@ai-sdk/provider').LanguageModelV4GenerateResult}
 */
export function say(text) {
  return {
    content: [{ type: 'text', text }],
    finishReason: { unified: 'stop', raw: 'end_turn' },
    usage: usage(),
    warnings: [],
  };
}

function usage() {
  return {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  };
}

/**
 * Stand in for AI Gateway for this test. The model answers its nth call with `script(n)`, counting from 1.
 * @param {import('node:test').TestContext} t
 * @param {(callNumber: number, options: import('@ai-sdk/provider').LanguageModelV4CallOptions) => import('@ai-sdk/provider').LanguageModelV4GenerateResult} script
 */
export function fakeModel(t, script) {
  /** @type {import('@ai-sdk/provider').LanguageModelV4CallOptions[]} */
  const calls = [];
  const model = new MockLanguageModelV4({
    modelId: MODEL,
    doGenerate: async (options) => {
      calls.push(options);
      return script(calls.length, options);
    },
  });
  const original = globalThis.AI_SDK_DEFAULT_PROVIDER;
  globalThis.AI_SDK_DEFAULT_PROVIDER = new MockProviderV4({ languageModels: { [MODEL]: model } });
  t.after(() => {
    globalThis.AI_SDK_DEFAULT_PROVIDER = original;
  });
  return {
    calls,
    get inputs() {
      return calls.map((options) =>
        options.prompt
          .filter((message) => message.role !== 'system')
          .map((message) => ({
            role: message.role,
            content:
              typeof message.content === 'string'
                ? message.content
                : message.content.map((part) => ('text' in part ? part.text : part.type)).join(''),
          })),
      );
    },
    /** @param {number} [callNumber] */
    toolNames: (callNumber = 1) => (calls[callNumber - 1].tools ?? []).map((t) => t.name).sort(),
    /** @param {number} [callNumber] */
    system: (callNumber = 1) => {
      const message = calls[callNumber - 1].prompt.find((m) => m.role === 'system');
      return /** @type {string} */ (message?.content);
    },
  };
}

export const SLACK_MCP_TOOLS = [
  'slack_create_canvas',
  'slack_read_canvas',
  'slack_read_channel',
  'slack_read_thread',
  'slack_search_public',
  'slack_search_public_and_private',
  'slack_send_message',
  'slack_update_canvas',
];

/**
 * Stand in for the Slack MCP Server for this test, offering every tool it has.
 * Returns the tokens the agent connected with and how many connections closed.
 * @param {import('node:test').TestContext} t
 */
export function fakeSlackMcp(t) {
  /** @type {string[]} */
  const tokens = [];
  const state = { closed: 0 };
  const connect = mock.method(slackMcp, 'connectAsUser', async (/** @type {string} */ token) => {
    tokens.push(token);
    return {
      tools: async () =>
        Object.fromEntries(
          SLACK_MCP_TOOLS.map((name) => [
            name,
            tool({ description: name, inputSchema: z.object({}), execute: async () => `${name} ran` }),
          ]),
        ),
      close: async () => {
        state.closed++;
      },
    };
  });
  t.after(() => connect.mock.restore());
  return { tokens, state };
}

/**
 * The names of the tools offered to the model on its `callNumber`th call, counting from 1.
 * @param {ReturnType<typeof fakeModel>} model
 * @param {number} [callNumber]
 */
export function toolNames(model, callNumber = 1) {
  return model.toolNames(callNumber);
}

/**
 * The system prompt the model got on its `callNumber`th call, counting from 1.
 * @param {ReturnType<typeof fakeModel>} model
 * @param {number} [callNumber]
 */
export function instructions(model, callNumber = 1) {
  return model.system(callNumber) ?? '';
}

function mapCache() {
  /** @type {Map<string, unknown>} */
  const entries = new Map();
  return /** @type {any} */ ({
    get: async (/** @type {string} */ key) => entries.get(key) ?? null,
    set: async (/** @type {string} */ key, /** @type {unknown} */ value) => {
      entries.set(key, value);
    },
    delete: async (/** @type {string} */ key) => {
      entries.delete(key);
    },
    expireTag: async () => {},
  });
}

/**
 * Give the conversation and stop stores empty caches for this test.
 * @param {import('node:test').TestContext} t
 */
export function freshStores(t) {
  const stores = /** @type {any[]} */ ([conversationStore, stopStore]);
  const originals = stores.map((store) => store._cache);
  for (const store of stores) {
    store._cache = mapCache();
  }
  t.after(() => {
    stores.forEach((store, i) => {
      store._cache = originals[i];
    });
  });
}

/**
 * A model response that fails once the run was aborted, like a real provider call.
 * @param {import('@ai-sdk/provider').LanguageModelV4CallOptions} options
 * @param {import('@ai-sdk/provider').LanguageModelV4GenerateResult} response
 */
export function unlessAborted(options, response) {
  if (options.abortSignal?.aborted) {
    throw new Error('This operation was aborted');
  }
  return response;
}
