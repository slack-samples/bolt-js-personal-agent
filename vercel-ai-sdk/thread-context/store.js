import { getCache } from '@vercel/functions';

/**
 * Conversation history keyed by channel, thread, and requester, in the Vercel Runtime Cache.
 *
 * The cache can't be listed, so each write also sets a marker for the thread that `hasThread` reads.
 */
export class ConversationStore {
  /**
   * @param {import('@vercel/functions').RuntimeCache} [cache]
   * @param {number} [ttlSeconds=86400]
   */
  constructor(cache = getCache({ namespace: 'thread-context' }), ttlSeconds = 86400) {
    /** @private @type {import('@vercel/functions').RuntimeCache} */
    this._cache = cache;
    /** @private @type {number} */
    this._ttlSeconds = ttlSeconds;
  }

  /**
   * @param {string} channelId
   * @param {string} threadTs
   * @param {string} userId
   * @returns {Promise<import('ai').ModelMessage[] | null>}
   */
  async getHistory(channelId, threadTs, userId) {
    const messages = await this._cache.get(`${channelId}:${threadTs}:${userId}`);
    if (!messages) return null;
    return /** @type {import('ai').ModelMessage[]} */ (messages);
  }

  /**
   * @param {string} channelId
   * @param {string} threadTs
   * @param {string} userId
   * @param {import('ai').ModelMessage[]} messages
   * @returns {Promise<void>}
   */
  async setHistory(channelId, threadTs, userId, messages) {
    await this._cache.set(`${channelId}:${threadTs}:${userId}`, messages, { ttl: this._ttlSeconds });
    await this._cache.set(`thread:${channelId}:${threadTs}`, true, { ttl: this._ttlSeconds });
  }

  /**
   * Whether anyone has an unexpired conversation in the thread.
   * @param {string} channelId
   * @param {string} threadTs
   * @returns {Promise<boolean>}
   */
  async hasThread(channelId, threadTs) {
    return (await this._cache.get(`thread:${channelId}:${threadTs}`)) === true;
  }
}
