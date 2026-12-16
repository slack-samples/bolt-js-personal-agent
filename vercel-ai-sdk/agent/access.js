const OWNER_PLACEHOLDER = 'YOUR_SLACK_USER_ID';

/**
 * @returns {string | null}
 */
export function ownerUserId() {
  const owner = process.env.OWNER_USER_ID;
  return owner && owner !== OWNER_PLACEHOLDER ? owner : null;
}

/**
 * @param {import('@slack/bolt').Logger} logger
 * @returns {void}
 */
export function warnIfNoOwner(logger) {
  if (ownerUserId()) return;
  logger.warn(
    'OWNER_USER_ID is unset or still the YOUR_SLACK_USER_ID placeholder, so nobody owns this agent. ' +
      'Onboarding and /brief stay locked until you fix it. Set OWNER_USER_ID to your Slack user ID in .env and restart, or in your Vercel environment variables and redeploy.',
  );
}

/**
 * @param {string | null | undefined} userId
 * @returns {boolean}
 */
export function isOwner(userId) {
  const owner = ownerUserId();
  return owner !== null && userId === owner;
}

/**
 * @param {string | null | undefined} userToken
 * @param {boolean} isPrivateReply
 * @returns {string | undefined}
 */
export function replyUserToken(userToken, isPrivateReply) {
  return isPrivateReply ? userToken || undefined : undefined;
}
