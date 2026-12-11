import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, it, mock } from 'node:test';

import { AgentDeps } from '../../agent/deps.js';
import {
  BlobSoulStore,
  FileSoulStore,
  hasBlobStore,
  isTemplate,
  loadSoul,
  SOUL_BLOB_PATHNAME,
  saveSoul,
  TEMPLATE_PATH,
} from '../../agent/soul.js';
import { updateSoul } from '../../agent/tools/index.js';
import { invoke, withSoul } from '../helpers.js';

/** @param {import('node:test').TestContext} t */
function tmpStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soul-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new FileSoulStore(path.join(dir, 'SOUL.md'));
}

function fakeBlob() {
  /** @type {Map<string, string>} */
  const blobs = new Map();
  return {
    blobs,
    get: mock.fn(async (/** @type {string} */ pathname) => {
      const body = blobs.get(pathname);
      if (body === undefined) return null;
      return { statusCode: 200, stream: new Response(body).body };
    }),
    put: mock.fn(async (/** @type {string} */ pathname, /** @type {string} */ body) => {
      blobs.set(pathname, body);
    }),
  };
}

describe('soul', () => {
  it('falls back to the template when SOUL.md is missing', async (t) => {
    const result = await loadSoul(tmpStore(t));
    assert.ok(result.includes('## Goals'));
    assert.ok(isTemplate(result));
  });

  it('round-trips a save and load in SOUL.md', async (t) => {
    const store = tmpStore(t);
    const content = '# Soul\n## Goals\nShip it';
    await saveSoul(content, store);
    const result = await loadSoul(store);
    assert.strictEqual(result, content);
    assert.ok(!isTemplate(result));
  });

  it('treats an unedited copy of the template as the template', async (t) => {
    const store = tmpStore(t);
    await saveSoul(`\n${fs.readFileSync(TEMPLATE_PATH, 'utf-8')}\n\n`, store);
    assert.ok(isTemplate(await loadSoul(store)));
  });

  it('does not treat an edited copy of the template as the template', async (t) => {
    const store = tmpStore(t);
    await saveSoul(fs.readFileSync(TEMPLATE_PATH, 'utf-8').replace('## Goals', '## Goals\n\nShip it'), store);
    assert.ok(!isTemplate(await loadSoul(store)));
  });

  it('falls back inline when the template is unreadable', async (t) => {
    const original = fs.readFileSync;
    const readFileSync = mock.method(fs, 'readFileSync', (/** @type {any[]} */ ...args) => {
      if (args[0] === TEMPLATE_PATH) {
        throw new Error('ENOENT');
      }
      return original(...args);
    });
    t.after(() => readFileSync.mock.restore());
    const result = await loadSoul(tmpStore(t));
    assert.ok(isTemplate(result));
    assert.ok(result.includes('## Goals'));
  });
});

describe('BlobSoulStore', () => {
  it('falls back to the template before the soul is saved', async () => {
    const result = await loadSoul(new BlobSoulStore(fakeBlob()));
    assert.ok(isTemplate(result));
  });

  it('round-trips a save and load in a private blob', async () => {
    const blob = fakeBlob();
    const store = new BlobSoulStore(blob);
    await saveSoul('# Soul\n## Goals\nShip it', store);
    assert.strictEqual(await loadSoul(store), '# Soul\n## Goals\nShip it');
    assert.deepStrictEqual(blob.put.mock.calls[0].arguments, [
      SOUL_BLOB_PATHNAME,
      '# Soul\n## Goals\nShip it',
      { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'text/markdown' },
    ]);
    assert.deepStrictEqual(blob.get.mock.calls[0].arguments, [
      SOUL_BLOB_PATHNAME,
      { access: 'private', useCache: false },
    ]);
  });
});

describe('hasBlobStore', () => {
  it('is true with a Blob token or store ID', () => {
    assert.strictEqual(hasBlobStore({ BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_1' }), true);
    assert.strictEqual(hasBlobStore({ BLOB_STORE_ID: 'store_1' }), true);
  });

  it('is false without either', () => {
    assert.strictEqual(hasBlobStore({}), false);
  });
});

describe('update_soul', () => {
  /** @type {AgentDeps} */
  let deps;

  beforeEach(() => {
    deps = new AgentDeps(/** @type {any} */ ({}), 'U123', 'C123', '1700000000.000100', '1700000000.000100');
  });

  it('is refused for non-owners', async (t) => {
    const saved = withSoul(t, null);
    deps.isOwner = false;
    deps.isPrivateReply = true;
    const result = await invoke(updateSoul, deps, { markdown: '# Soul\n## Goals\nTest' });
    assert.strictEqual(result, 'Only the owner can change the soul, in a direct message.');
    assert.deepStrictEqual(saved, []);
  });

  it('is refused in a channel', async (t) => {
    const saved = withSoul(t, null);
    deps.isOwner = true;
    deps.isPrivateReply = false;
    const result = await invoke(updateSoul, deps, { markdown: '# Soul\n## Goals\nTest' });
    assert.strictEqual(result, 'Only the owner can change the soul, in a direct message.');
    assert.deepStrictEqual(saved, []);
  });

  it('rejects empty markdown', async (t) => {
    const saved = withSoul(t, null);
    deps.isOwner = true;
    deps.isPrivateReply = true;
    const result = await invoke(updateSoul, deps, { markdown: '  ' });
    assert.strictEqual(result, "The soul can't be empty.");
    assert.deepStrictEqual(saved, []);
  });

  it('saves the soul for the owner in a DM', async (t) => {
    const saved = withSoul(t, null);
    deps.isOwner = true;
    deps.isPrivateReply = true;
    const content = '# Soul\n## Goals\nShip it';
    const result = await invoke(updateSoul, deps, { markdown: content });
    assert.strictEqual(result, 'Saved your soul.');
    assert.deepStrictEqual(saved, [content]);
  });

  it('reports a failed save', async (t) => {
    withSoul(t, null);
    const { soulStore } = await import('../../agent/soul.js');
    /** @type {any} */ (soulStore.save).mock.mockImplementation(async () => {
      throw new Error('read-only file system');
    });
    deps.isOwner = true;
    deps.isPrivateReply = true;
    const result = await invoke(updateSoul, deps, { markdown: '# Soul' });
    assert.strictEqual(result, 'Could not save your soul: read-only file system');
  });
});
