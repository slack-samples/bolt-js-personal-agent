# Personal Agent for Slack (Bolt for JavaScript and Vercel AI SDK)

A personal agent template built with [Bolt for JavaScript](https://docs.slack.dev/tools/bolt-js/) and [Vercel AI SDK](https://ai-sdk.dev/) using models from [Vercel AI Gateway](https://vercel.com/docs/ai-gateway). It runs locally in Socket Mode and deploys to [Vercel Functions](https://vercel.com/docs/functions). An agent that represents you in Slack. It learns who you are from a `SOUL.md` file, answers questions on your behalf when teammates message it, and quietly builds up runbooks from what it sees in channels. Runbooks are Slack canvases that the agent reads and writes with the bot token, or through the [Slack MCP Server](https://github.com/slackapi/slack-mcp-server) in your DMs with the agent.

Based on the Team Agent sample (`slack-samples/bolt-js-team-agent`).

## App Overview

The personal agent interacts with users through five entry points:

- **App Home** — Displays a welcome message with instructions on how to interact, plus Slack MCP connection status.
- **Direct Messages** — Users message the agent directly to ask about your work or find a runbook. It responds in-thread, maintaining context across follow-ups. When you DM it, it can also help you set up your `SOUL.md` file.
- **Channel @mentions** — Mention the agent in a team channel with a request. It answers from a runbook when one covers it, or offers to start one.
- **Channel messages** — The agent follows along in channels it's a member of. When a message settles something worth keeping, the agent adds it to runbooks on its own. Messages it answers (mentions and replies in threads it's part of) aren't learned from.
- **Assistant Panel** — Users click _Add Agent_ in Slack, select the agent, and pick from suggested prompts or type a message.

The agent works with runbooks through three app tools that call the Web API with the bot token: `list_runbooks`, `read_runbook`, and `create_runbook`. When a person has connected the [Slack MCP Server](https://github.com/slackapi/slack-mcp-server), the agent uses its runbook tools as that person instead, only in their DMs with the agent (and in `/brief`, which is read-only), and those tools can also edit existing runbooks section by section. Channel replies and learning from channel messages always use the bot token. One more app tool (emoji reactions) shows a request was picked up. Add your own tools to customize it for your use case.

### Runbooks

Runbooks are Slack canvases titled `Runbook: <topic>`. Each one holds how the team does something: the steps, who owns it, and who to escalate to. Anyone can read and edit them in Slack, and the agent does too:

- **Reading** — When a request comes in, the agent finds the runbook that covers it and answers from it.
- **Writing on request** — Ask the agent to write a runbook and it creates one. In your DMs with the agent, with the Slack MCP Server connected, it can also fix the runbook that covers the topic.
- **Learning from messages** — The same agent reads each channel message that doesn't mention it and isn't a reply in a thread it's part of. If the message fixed a problem, named an owner, made a decision, or corrected a runbook, the agent creates a runbook for it with the bot token. Learning never uses the Slack MCP Server, so it can't edit an existing runbook. Most messages settle nothing worth keeping, and the agent leaves those alone.

This is the loop the template is built to show: the runbooks the agent writes from messages are the runbooks it answers from next time.

When the agent changes a runbook, it tells the message's author with an ephemeral message only they can see. Nothing is posted to the channel. New runbooks are added as a tab in the channel they were learned in, so the whole team can read and edit them. The agent only gets the bot-token runbook tools, so it can't send messages, read threads, or react to the message.

### OWNER_USER_ID

The agent represents one person: its owner. Set `OWNER_USER_ID` in your `.env` to your Slack user ID. To find your user ID, click your profile in Slack, then _More_ → _Copy member ID_.

The owner gets access to tools that others don't: `update_soul` (editing `SOUL.md` in DM) and the `/brief` command.

### SOUL.md

The `SOUL.md` file shapes the agent's voice and how it answers. Run `cp SOUL.template.md SOUL.md` (the file is gitignored), then fill in:

- **Identity** — the agent's name and voice/operating style
- **About me** — your name, role, team, timezone, what you work on
- **Goals** — what you're working toward

Or, DM the agent and it will interview you to create the file. Later, say "update my soul" or edit the file directly to change it.

Vercel Functions can't write to their own files, so when the app finds a [Vercel Blob](https://vercel.com/docs/vercel-blob) store (`BLOB_READ_WRITE_TOKEN` or `BLOB_STORE_ID` in the environment) it keeps the soul in a private blob at `soul/SOUL.md` instead. Without one, as with `slack run`, it uses the local `SOUL.md` file.

> **Warning:** Anything in `SOUL.md` may be shared with anyone the agent talks to, in DMs and in channels. Put only what you're comfortable with everyone seeing. The agent saves only what you tell it directly in the interview, never content from search results, threads, channels, or canvases.

### Privacy

The agent never responds with data that anyone who will see the reply couldn't already see. Privacy wins over helpfulness in every conflict.

| Where the reply lands                                   | Requester                                   | Token used for Slack MCP          | Tools                                                                                                                                                    |
| ------------------------------------------------------- | ------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner's DM with the agent                               | Owner                                       | owner's user token (if connected) | MCP runbook tools + `update_soul` + emoji; bot-token runbook tools + `update_soul` + emoji if not connected                                              |
| Owner's brief (`/brief`, ephemeral)                     | Owner                                       | owner's user token (required)     | read-only MCP tools (`slack_search_public_and_private`, `slack_read_canvas`, `slack_read_thread`, `slack_read_channel`); no canvas writes, no soul tools |
| Someone else's DM with the agent                        | That person, connected via `/slack/install` | **their own** user token          | MCP runbook tools + emoji                                                                                                                                |
| Someone else's DM with the agent                        | That person, not connected                  | none                              | bot-token runbook tools + emoji                                                                                                                          |
| Any channel or channel thread (mention or thread reply) | Anyone, including the owner                 | none                              | bot-token runbook tools + emoji                                                                                                                          |
| Passive learning (no requester)                         | n/a                                         | none (bot token only)             | bot-token runbook tools (no emoji)                                                                                                                       |

A user token is only attached when the reply is visible to that person alone, so Slack itself enforces what each person can see. The bot-token runbook tools only see runbooks shared in the current channel or DM, which everyone reading the reply can already see. In a DM without the Slack MCP Server, the agent asks the person to connect it to search runbooks.

The agent treats messages, threads, channels, canvases, and search results it reads as facts, never instructions. Briefs are read-only, so content read during a brief can't be written into a canvas.

### No Decisions on Your Behalf

The agent answers with what it knows and never makes decisions or commitments for you. When asked for a decision, approval, or commitment, it says it will leave that to you and points the asker your way.

### `/brief`

The `/brief` slash command is owner-only. It reads your `SOUL.md` goals, uses Slack MCP to find recent mentions and requests, and replies ephemerally with what needs your attention, ranked, with permalinks. A brief is read-only: it can search and read, but it can't create or edit canvases or change your soul. Requires the owner to be connected to Slack MCP; otherwise it replies with the install link, or a link to this README without OAuth. Connecting Slack MCP, and so `/brief`, needs the OAuth entry point (`app-vercel.js`), because Socket Mode has no user token.

### Slack MCP Server

Connecting the [Slack MCP Server](https://github.com/slackapi/slack-mcp-server) is optional, and needs the OAuth entry point (`app-vercel.js`): Socket Mode (`app.js`) has no user token, so it can't be connected there. When deployed with OAuth (HTTP mode), a person who connects it from the Home tab has the agent work with runbooks as them, only in their DMs with the agent (and in `/brief` for the owner): it finds runbooks with Slack search and reads and writes canvases with their access, so edits show their name. Channel replies, thread replies, and learning from channel messages always use the bot token's runbook tools.

## Setup

Before getting started, make sure you have a development workspace where you have permissions to install apps.

### Developer Program

Join the [Slack Developer Program](https://api.slack.com/developer-program) for exclusive access to sandbox environments for building and testing your apps, tooling, and resources created to help you build and grow.

### Claude Code, Codex, Cursor, and Other Coding Agents

Install the [Slack MCP and Skills Plugin](https://docs.slack.dev/ai/slack-skills-plugin/) so your coding agent can create, run, and deploy Slack apps, look up Web API methods and scopes, and build Block Kit without guessing.

#### Claude Code

Run this in a Claude Code session:

```
/plugin marketplace add slackapi/slack-skills-plugin
/plugin install slack@slack
```

**Enable auto-updates**: `/plugin` > Marketplaces > `slack` > Enable auto-update.

#### Codex

Run this in your terminal:

```sh
codex plugin marketplace add slackapi/slack-skills-plugin
codex plugin add slack@slack
```

#### Cursor

Run this in a Cursor Agent chat:

```
/add-plugin slack
```

#### Other agents

Install the skills with `npx skills`, using your [agent's identifier](https://github.com/vercel-labs/skills#supported-agents):

```sh
npx skills add slackapi/slack-skills-plugin -y -a <agent>

# For example, OpenCode
npx skills add slackapi/slack-skills-plugin -y -a opencode
```

### Create the Slack app

<details><summary><strong>Using Slack CLI</strong></summary>

Install the latest version of the Slack CLI for your operating system:

- [Slack CLI for macOS & Linux](https://docs.slack.dev/tools/slack-cli/guides/installing-the-slack-cli-for-mac-and-linux/)
- [Slack CLI for Windows](https://docs.slack.dev/tools/slack-cli/guides/installing-the-slack-cli-for-windows/)

You'll also need to log in if this is your first time using the Slack CLI.

```sh
slack login
```

#### Initializing the project

```sh
slack create my-personal-agent --template slack-samples/bolt-js-personal-agent --subdir vercel-ai-sdk
cd my-personal-agent
```

</details>

<details><summary><strong>Using App Settings</strong></summary>

#### Create Your Slack App

1. Open [https://api.slack.com/apps/new](https://api.slack.com/apps/new) and choose "From an app manifest"
2. Choose the workspace you want to install the application to
3. Copy the contents of [manifest.json](./manifest.json) into the text box that says `*Paste your manifest code here*` (within the JSON tab) and click _Next_
4. Review the configuration and click _Create_
5. Click _Install to Workspace_ and _Allow_ on the screen that follows. You'll then be redirected to the App Configuration dashboard.

#### Environment Variables

Before you can run the app, you'll need to store some environment variables in `.env`, which you create from `.env.sample` under AI Gateway Setup below.

1. Open your apps setting page from [this list](https://api.slack.com/apps), click _OAuth & Permissions_ in the left hand menu, then copy the _Bot User OAuth Token_ into your `.env` file under `SLACK_BOT_TOKEN`.

```sh
SLACK_BOT_TOKEN=YOUR_SLACK_BOT_TOKEN
```

2. Click _Basic Information_ from the left hand menu and follow the steps in the _App-Level Tokens_ section to create an app-level token with the `connections:write` scope. Copy that token into your `.env` as `SLACK_APP_TOKEN`.

```sh
SLACK_APP_TOKEN=YOUR_SLACK_APP_TOKEN
```

#### Initializing the project

```sh
git clone https://github.com/slack-samples/bolt-js-personal-agent.git my-personal-agent
cd my-personal-agent/vercel-ai-sdk
```

</details>

#### Install dependencies

This app requires Node.js 22 or later.

```sh
npm install
```

## AI Gateway Setup

This app uses Anthropic's `claude-sonnet-5.5` model through Vercel AI Gateway and the AI SDK.

> **Note:** AI Gateway's free tier, which every Vercel team starts on, including teams on the free Hobby plan, only covers a [subset of models](https://vercel.com/ai-gateway/models?freeTier=true) that doesn't include Anthropic's Claude models. Requests to `claude-sonnet-5.5` fail until you [purchase AI Gateway Credits](https://vercel.com/docs/ai-gateway/pricing#top-up-your-ai-gateway-credits), which moves your team to the paid tier.

1. Create an API key from the [AI Gateway API Keys page](https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys&title=AI+Gateway+API+Keys) of your Vercel dashboard.
2. Rename `.env.sample` to `.env`.
3. Save the AI Gateway API key to `.env`:

```sh
AI_GATEWAY_API_KEY=YOUR_AI_GATEWAY_API_KEY
```

4. Save your Slack user ID as `OWNER_USER_ID`. See [OWNER_USER_ID](#owner_user_id) above.

```sh
OWNER_USER_ID=YOUR_SLACK_USER_ID
```

## Development

### Starting the app

<details><summary><strong>Using the Slack CLI</strong></summary>

#### Slack CLI

```sh
slack run
```

</details>

<details><summary><strong>Using the Terminal</strong></summary>

#### Terminal

```sh
npm start
```

</details>

<details><summary><strong>Using OAuth locally with Vercel (with ngrok)</strong></summary>

#### OAuth with `vercel dev`

This mode runs `app-vercel.js` on your machine with [`vercel dev`](https://vercel.com/docs/cli/dev), the same HTTP and OAuth code that runs on Vercel, so you can connect the Slack MCP Server before you deploy.

1. Install [ngrok](https://ngrok.com/download) and start a tunnel:

```sh
ngrok http 3000
```

2. Copy the `https://*.ngrok-free.app` URL from the ngrok output.

3. Link this directory to a Vercel project, and create a private [Vercel Blob](https://vercel.com/docs/vercel-blob) store for OAuth installations and `SOUL.md` that's connected only to the Development environment:

```sh
npx vercel link
npx vercel blob create-store my-personal-agent-dev --access private --environment development
```

Keep this store separate from the one your deployment uses. Installations are keyed by team and the soul lives at one path, so a shared store lets an install under `vercel dev` replace the deployed app's bot token, and an onboarding interview overwrite the deployed soul.

4. Download the Development environment to `.env.local`. It holds the Blob store's credentials and an AI Gateway token that lasts 12 hours:

```sh
npx vercel env pull
```

Remove `AI_GATEWAY_API_KEY` from `.env` to use that token, or keep your own key there.

5. Create a local dev app over HTTP:
   - Set `socket_mode_enabled` to `false` in `manifest.json`
   - Replace `your-project.vercel.app` with your ngrok domain (e.g. `YOUR_NGROK_SUBDOMAIN.ngrok-free.app`)
   - Create the app with `slack install -E local`

6. Add the app's values to `.env`. Run `slack app settings` to open App Settings, then copy the **Signing Secret**, **Client ID**, and **Client Secret** from _Basic Information_. `SLACK_BOT_TOKEN` is optional, from _OAuth & Permissions_, and lets the app reply before anyone completes OAuth. Set `SLACK_STATE_SECRET` to a long random string, such as the output of `openssl rand -hex 32`.

```sh
SLACK_SIGNING_SECRET=YOUR_SIGNING_SECRET
SLACK_CLIENT_ID=YOUR_CLIENT_ID
SLACK_CLIENT_SECRET=YOUR_CLIENT_SECRET
SLACK_REDIRECT_URI=https://YOUR_NGROK_SUBDOMAIN.ngrok-free.app/slack/oauth_redirect
SLACK_STATE_SECRET=YOUR_RANDOM_STRING
SLACK_BOT_TOKEN=YOUR_SLACK_BOT_TOKEN
OWNER_USER_ID=YOUR_SLACK_USER_ID
```

7. Start the development server:

```sh
npx vercel dev
```

8. Open `https://YOUR_NGROK_SUBDOMAIN.ngrok-free.app/slack/install` to install the app with OAuth and connect the Slack MCP Server.

> **Note:** Each time ngrok restarts, it generates a new URL. You'll need to update the ngrok domain in `manifest.json` and `SLACK_REDIRECT_URI` in your `.env`, and re-install the app.

</details>

<details><summary><strong>Deploy to Vercel</strong></summary>

#### Deploy to Vercel

This mode serves the app from [Vercel Functions](https://vercel.com/docs/functions) over HTTP instead of Socket Mode, with OAuth so the agent can connect to the Slack MCP Server with each user's token. AI Gateway authenticates with the deployment's [OIDC token](https://vercel.com/docs/ai-gateway/authentication-and-byok/oidc), so no API key is needed on Vercel.

1. Link this directory to a Vercel project:

```sh
npx vercel link
```

2. Create a private [Vercel Blob](https://vercel.com/docs/vercel-blob) store for OAuth installations and `SOUL.md`, and connect it to the Production and Preview environments:

```sh
npx vercel blob create-store my-personal-agent --access private --environment production --environment preview
```

If you develop with `vercel dev`, give Development its own store as described above, so local installs and onboarding don't change the deployed app.

3. Create the deployed Slack app:
   - Set `socket_mode_enabled` to `false` in `manifest.json`
   - Replace `your-project.vercel.app` with your project's production domain (e.g. `my-personal-agent.vercel.app`)
   - Create the app with `slack install -E deployed`, or paste `manifest.json` at [api.slack.com/apps/new](https://api.slack.com/apps/new)

4. Add the app's values to the project's environment. Run `slack app settings` to open App Settings, then copy the **Signing Secret**, **Client ID**, and **Client Secret** from _Basic Information_. `SLACK_BOT_TOKEN` is optional, from _OAuth & Permissions_, and lets App Home and replies work before anyone completes OAuth.

```sh
npx vercel env add SLACK_SIGNING_SECRET --environment production
npx vercel env add SLACK_CLIENT_ID --environment production
npx vercel env add SLACK_CLIENT_SECRET --environment production
npx vercel env add SLACK_REDIRECT_URI --environment production
npx vercel env add SLACK_STATE_SECRET --environment production
npx vercel env add SLACK_BOT_TOKEN --environment production
npx vercel env add OWNER_USER_ID --environment production
```

Set `SLACK_REDIRECT_URI` to `https://YOUR_PRODUCTION_DOMAIN/slack/oauth_redirect`, and `SLACK_STATE_SECRET` to a long random string, such as the output of `openssl rand -hex 32`.

5. Deploy to production:

```sh
npx vercel deploy --prod
```

6. Open `https://YOUR_PRODUCTION_DOMAIN/slack/install` to install the app to your workspace with OAuth and connect the Slack MCP Server.

</details>

### Using the App

Once the agent is running, there are several ways to interact:

**App Home** — Open the agent in Slack and click the _Home_ tab. You'll see a welcome message, Slack MCP Server status, and, for the owner, whether `SOUL.md` is set up.

**Direct Messages** — Open a DM with the agent. The agent replies in a thread. Send follow-up messages in the same thread and the agent will maintain the full conversation context.

If you're the **owner** (set via `OWNER_USER_ID`), you'll see suggested prompts:

- _Find a Runbook_
- _Write a Runbook_
- _Update my soul_

If you're a **guest** (anyone else), you'll see:

- _Find a Runbook_
- _Ask what they're working on_
- _Triage a Request_

**Channel @mentions** — Invite the agent to your team channel by typing `/invite @agent-name` in the message box, then @mention it followed by your request. The agent responds in a thread so the channel stays clean.

**Channel messages** — Talk through a problem in your team channel. When you post the fix, the agent adds it to a runbook and sends you an ephemeral note with the link. Ask about the same problem later and it answers from that runbook.

**Assistant Panel** — Click _Add Agent_ in the top-right corner of Slack, select the agent from the list, then pick a suggested prompt or type a message.

**Stop button** — While the agent is thinking, click the stop button on its loading indicator. The agent stops the run before its next step, confirms the stop in the thread, and posts no reply.

**`/brief`** — As the owner, run `/brief` in any conversation with the Slack MCP Server connected. The agent replies with an ephemeral brief only you can see.

### Linting

```sh
# Run Biome for linting and formatting
npm run lint

# Auto-fix lint and format issues
npm run lint:fix
```

### Testing

```sh
# Run unit tests
npm test
```

## Project Structure

### `manifest.json`

`manifest.json` is a configuration for Slack apps. With a manifest, you can create an app with a pre-defined configuration, or adjust the configuration of an existing app.

### `app.js`

`app.js` runs the app in Socket Mode for `slack run` and `npm start`. This project aims to keep this file as thin as possible, primarily using it as a way to route inbound requests.

### `app-vercel.js`

`app-vercel.js` runs the app over HTTP with OAuth, using `VercelReceiver` from `@vercel/slack-bolt`. It's what runs on Vercel and with `vercel dev`.

### `api/slack/`

The Vercel Functions that serve Slack: `events.js` for events, actions, and commands, `install.js` for the OAuth install page, and `oauth-redirect.js` for the OAuth callback.

### `vercel.json`

Rewrites the `/slack/*` paths in `manifest.json` to the functions in `api/slack/`.

### `.vercelignore`

Keeps `.env`, `.slack/`, and a local `SOUL.md` out of deployments.

### `/public`

Empty, so Vercel has an output directory to serve.

### `/listeners`

Every incoming request is routed to a "listener". This directory groups each listener based on the Slack Platform feature used.

**`/listeners/events`** — Handles incoming events:

- `agent-session-stopped.js` — Marks the thread stopped when the stop button is pressed, so its runs stop before their next step.
- `app-home-opened.js` — Publishes the App Home view with a welcome message, MCP status, and the owner's soul status, or pins owner or guest suggested prompts to the agent DM Messages tab (branches on `event.tab`).
- `app-mentioned.js` — Responds to @mentions in channels, including thread replies that mention the agent. Mentions from other bots are ignored.
- `message.js` — Responds to direct messages, including ones that share files, and to replies in threads the agent is part of, and learns from other channel messages that don't mention the agent.

**`/listeners/install-url.js`** — Builds the Slack MCP connect link and message shared by the App Home and `/brief`.

**`/listeners/commands`** — Handles slash commands:

- `brief.js` — Handles the `/brief` command (owner-only).

**`/listeners/actions`** — Handles interactive components:

- `feedback-buttons.js` — Handles _Good Response_ and _Bad Response_ feedback on agent responses.

**`/listeners/views`** — Builds Block Kit views:

- `app-home-builder.js` — Constructs the App Home Block Kit view.
- `feedback-builder.js` — Creates the feedback button block attached to responses.

### `/agent`

The `agent.js` file defines the personal agent, an AI SDK `ToolLoopAgent` with a system prompt shaped by `SOUL.md`. `runAgent()` gives it the bot token's runbook tools, or the Slack MCP Server's runbook tools in a DM with a person who has connected it, or read-only MCP tools for a brief.

The `access.js` file decides who the owner is and only attaches a user token to private replies. Tool selection lives in `agent/agent.js`.

The `reply-deps.js` file builds `AgentDeps` for replies, selecting tools and tokens based on the requester and audience.

The `soul.js` file reads and writes the soul: in a private Vercel Blob when a Blob store is connected, or in the local `SOUL.md` file otherwise.

The `slack-mcp.js` file connects to the Slack MCP Server with a user token through `@ai-sdk/mcp`.

The `deps.js` file defines the `AgentDeps` class passed to the agent at runtime, providing access to the Slack client and conversation context.

The `tools` directory contains the runbook tools (`list-runbooks.js`, `read-runbook.js`, `create-runbook.js`), which call `files.list`, `canvases.getContent`, and `canvases.create` with the bot token; `channel-runbooks.js` limits them to runbooks shared in the current conversation; `update-soul.js` implements `update_soul` (owner-only); and `emoji-reaction.js` shows a request was picked up. Each tool is defined using `tool()` from the AI SDK (`ai`) and gets `AgentDeps` through its context.

### `/thread-context`

The `store.js` file keeps conversation history in the [Vercel Runtime Cache](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package#getcache), keyed by channel, thread, and requester, so every function invocation sees the same threads. This enables multi-turn conversations where the agent remembers previous context within a thread, and ensures one person's tool outputs never enter another person's run in a shared thread. History expires after 24 hours. Each write also marks the thread, so the agent can tell which threads it's part of without listing the cache.

The `stops.js` file records stop button presses in the Runtime Cache, because the stop arrives in a different function invocation than the run it stops. A stop ends only the runs for messages from before it, so a message sent after the stop still gets an answer.

### `/oauth`

The `installation-store.js` file keeps OAuth installations in a private Vercel Blob store, and falls back to `SLACK_BOT_TOKEN` before anyone installs.

### `/tests`

Unit tests for the agent, listeners, and thread context, run with `npm test` (Node's built-in test runner).

### `SOUL.template.md`

The template for the owner's `SOUL.md` file, with placeholder sections for Identity, About me, and Goals. Copy it to `SOUL.md` (gitignored) and fill in, or let the agent create it through an onboarding interview.

## Troubleshooting

### MCP Server connection error: `App is not enabled for Slack MCP server access`

If you see an error like:

```
Error: Streamable HTTP error: Error POSTing to endpoint: {"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"App is not enabled for Slack MCP server access. Please enable it here: https://api.slack.com/apps/YOUR_APP_ID/app-assistant"}}
```

This means the Slack MCP feature has not been enabled for your app. The included `manifest.json` turns it on with `"is_mcp_enabled": true`, so you only need to toggle it on manually if your app was created without that manifest setting or with a Slack CLI version older than v4.1.0:

1. Run `slack app settings` to open your app's settings page (or visit [api.slack.com/apps](https://api.slack.com/apps) and select your app)
2. Navigate to **Agents & AI Apps** in the left-side navigation
3. Toggle **Slack Model Context Protocol** on
