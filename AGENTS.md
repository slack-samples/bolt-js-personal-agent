# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

## What This Is

A monorepo with three functionally identical implementations of the Personal Agent for Slack built with Bolt for JavaScript, each self-contained with its own `AGENTS.md`. The agent answers as its owner's agent, shaped by `SOUL.md`, and keeps runbooks current:

- `claude-agent-sdk/`: Claude Agent SDK
- `openai-agents-sdk/`: OpenAI Agents SDK
- `vercel-ai-sdk/`: Vercel AI SDK, deployed to Vercel

Work and run commands inside one of them. Keep the three in parity: a user-facing change to one usually belongs in the others.

The root `biome.json` lints the files at the root, like this one and the README, and skips all three directories. Run `claude-agent-sdk/node_modules/.bin/biome check .` from the root after installing `claude-agent-sdk/`. CI runs the same in `.github/workflows/lint.yml`.

## Slack Plugin

To install the Slack plugin for your coding agent, follow [Claude Code, Codex, Cursor, and Other Coding Agents](./README.md#claude-code-codex-cursor-and-other-coding-agents) in the README.

## Slack Skills

Slack skills are pre-installed in `.agents/skills` (and `.claude/skills` for Claude Code). Use them for Slack work. If the Slack plugin is installed, prefer its `slack:` skills, such as `slack:block-kit`, which may be newer. To update the pre-installed skills, run `npx --yes skills@1 add slackapi/slack-skills-plugin#<tag> --skill '*' --agent universal --agent claude-code --copy --yes` from this folder, with `<tag>` set to the latest release from https://github.com/slackapi/slack-skills-plugin/releases.

## Before you finish

Run `npm run lint`, `npm run check`, and `npm test` inside the app directory. CI runs the same on every PR.

## Code Style

- Kebab-case filenames
- No code comments. Make the code explain itself with clear names, tests, or types. Put the reason for a change in the PR description.
