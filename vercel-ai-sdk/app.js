import 'dotenv/config';

import { App, LogLevel } from '@slack/bolt';

import { warnIfNoOwner } from './agent/access.js';
import { registerListeners } from './listeners/index.js';

const app = new App({
  token: process.env.SLACK_BOT_TOKEN,
  appToken: process.env.SLACK_APP_TOKEN,
  socketMode: true,
  logLevel: LogLevel.DEBUG,
  ignoreSelf: false,
  clientOptions: { slackApiUrl: process.env.SLACK_API_URL },
});

registerListeners(app);
warnIfNoOwner(app.logger);

(async () => {
  await app.start();
  app.logger.info('Personal Agent is running!');
})();
