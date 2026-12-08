import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { get, put } from '@vercel/blob';

export const SOUL_PATH = fileURLToPath(new URL('../SOUL.md', import.meta.url));
export const TEMPLATE_PATH = fileURLToPath(new URL('../SOUL.template.md', import.meta.url));
export const SOUL_BLOB_PATHNAME = 'soul/SOUL.md';

const FALLBACK_TEMPLATE = '# Soul\n\n## Identity\n\n## About me\n\n## Goals\n';

/**
 * @typedef {Object} SoulStore
 * @property {() => Promise<string | null>} load
 * @property {(markdown: string) => Promise<void>} save
 */

/**
 * Keeps the soul in `SOUL.md` next to the app, for `slack run` and `npm start`.
 * @implements {SoulStore}
 */
export class FileSoulStore {
  /**
   * @param {string} [path]
   */
  constructor(path = SOUL_PATH) {
    /** @private @type {string} */
    this._path = path;
  }

  /**
   * @returns {Promise<string | null>}
   */
  async load() {
    try {
      return await readFile(this._path, 'utf-8');
    } catch {
      return null;
    }
  }

  /**
   * @param {string} markdown
   * @returns {Promise<void>}
   */
  async save(markdown) {
    await writeFile(this._path, markdown);
  }
}

/**
 * Keeps the soul in a private Vercel Blob, since Vercel Functions can't write to their own files.
 * @implements {SoulStore}
 */
export class BlobSoulStore {
  /**
   * @param {{ get: typeof get, put: typeof put }} [blob]
   */
  constructor(blob = { get, put }) {
    /** @private */
    this._blob = blob;
  }

  /**
   * @returns {Promise<string | null>}
   */
  async load() {
    const result = await this._blob.get(SOUL_BLOB_PATHNAME, { access: 'private', useCache: false });
    if (result?.statusCode !== 200) return null;
    return await new Response(result.stream).text();
  }

  /**
   * @param {string} markdown
   * @returns {Promise<void>}
   */
  async save(markdown) {
    await this._blob.put(SOUL_BLOB_PATHNAME, markdown, {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: 'text/markdown',
    });
  }
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {boolean}
 */
export function hasBlobStore(env = process.env) {
  return Boolean(env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID);
}

/** @type {SoulStore} */
export const soulStore = hasBlobStore() ? new BlobSoulStore() : new FileSoulStore();

/**
 * @returns {string}
 */
function loadTemplate() {
  try {
    return readFileSync(TEMPLATE_PATH, 'utf-8');
  } catch {
    return FALLBACK_TEMPLATE;
  }
}

/**
 * @param {SoulStore} [store]
 * @returns {Promise<string>}
 */
export async function loadSoul(store = soulStore) {
  return (await store.load()) ?? loadTemplate();
}

/**
 * @param {string} markdown
 * @param {SoulStore} [store]
 * @returns {Promise<void>}
 */
export async function saveSoul(markdown, store = soulStore) {
  await store.save(markdown);
}

/**
 * @param {string} text
 * @returns {boolean}
 */
export function isTemplate(text) {
  return text.trim() === loadTemplate().trim();
}
