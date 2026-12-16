import assert from 'node:assert';
import { describe, it, mock } from 'node:test';

import { isOwner, ownerUserId, replyUserToken, warnIfNoOwner } from '../../agent/access.js';
import { setEnv } from '../helpers.js';

describe('access', () => {
  it('isOwner matches OWNER_USER_ID', (t) => {
    setEnv(t, { OWNER_USER_ID: 'U0WNER' });
    assert.strictEqual(isOwner('U0WNER'), true);
    assert.strictEqual(isOwner('U0THER'), false);
  });

  it('has no owner when the env is unset', (t) => {
    setEnv(t, { OWNER_USER_ID: undefined });
    assert.strictEqual(ownerUserId(), null);
    assert.strictEqual(isOwner('U0WNER'), false);
    assert.strictEqual(isOwner(null), false);
    assert.strictEqual(isOwner(undefined), false);
  });

  it('has no owner when the env is empty', (t) => {
    setEnv(t, { OWNER_USER_ID: '' });
    assert.strictEqual(ownerUserId(), null);
  });

  it('replyUserToken only returns a token for private replies', () => {
    assert.strictEqual(replyUserToken('xoxp-1', true), 'xoxp-1');
    assert.strictEqual(replyUserToken('xoxp-1', false), undefined);
    assert.strictEqual(replyUserToken(undefined, true), undefined);
  });

  it('has no owner when OWNER_USER_ID is the placeholder', (t) => {
    setEnv(t, { OWNER_USER_ID: 'YOUR_SLACK_USER_ID' });
    assert.strictEqual(ownerUserId(), null);
    assert.strictEqual(isOwner('YOUR_SLACK_USER_ID'), false);
  });

  it('warns at startup when nobody owns the agent', (t) => {
    setEnv(t, { OWNER_USER_ID: undefined });
    const logger = { warn: mock.fn() };
    warnIfNoOwner(/** @type {any} */ (logger));
    assert.strictEqual(logger.warn.mock.callCount(), 1);
    assert.ok(logger.warn.mock.calls[0].arguments[0].includes('OWNER_USER_ID'));
  });

  it('does not warn when the agent has an owner', (t) => {
    setEnv(t, { OWNER_USER_ID: 'U0WNER' });
    const logger = { warn: mock.fn() };
    warnIfNoOwner(/** @type {any} */ (logger));
    assert.strictEqual(logger.warn.mock.callCount(), 0);
  });
});
