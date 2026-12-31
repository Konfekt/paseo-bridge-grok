# Verification

What the automated checks cover, which releases they ran against, and what to check when Grok Build or Paseo ships a new release. The commit history records when things changed and why.

## Supported versions

| Component  | Verified                                                                                                                                                                                    | Accepted                                                           | Rejected                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------- |
| Grok Build | 1.0.30 – 1.0.122 (live tests pass on 1.0.30, 1.0.33, 1.0.36, 1.0.37, 1.0.38, 1.0.39, 1.0.42, 1.0.45, 1.0.46, 1.0.50, 1.0.55, 1.0.60, 1.0.85, 1.0.97, 1.0.106, 1.0.112, 1.0.116 and 1.0.122) | Newer releases and pre-releases, with a one-time warning           | Below 1.0.30                                    |
| Paseo host | 0.23.x (locked helpers 0.23.2), 0.22.4, 0.21.3, 0.20.3, 0.19.1, 0.18.1, 0.17.1 and 0.16.2                                                                                                   | Anything matching `>=0.16.0`; above 0.23.x with a one-time warning | Below 0.16.0 (Paseo refuses to load the plugin) |

`src/versions.ts` holds the policy (`GROK_MIN_VERSION`, `GROK_TESTED_VERSION`, `PASEO_MIN_VERSION`, `PASEO_TESTED_VERSION`). Grok Build ships every release as a patch release, so only releases up to `GROK_TESTED_VERSION` exactly count as verified; for Paseo the whole tested minor line does. `paseo-plugin.json` holds the requirement Paseo enforces itself, and `tests/versions.test.ts` checks that it and the pinned `@getpaseo/*` packages match the constants.

The live tests run the released Paseo server at the locked helper version. Run against the 0.20.3, 0.19.1, 0.18.1, 0.17.1 and 0.16.2 servers with the 0.21.3 helpers, they pass too. To run them against another server, alias `@getpaseo/server` to that release's `dist/server/server/exports.js` in a local Vitest config (`resolve.alias`); the plugin keeps its own pinned helpers.

Two changes in Paseo 0.19 needed bridge changes:
- Paseo's ACP helpers no longer attach metadata to an agent's own `session/new`, which the bridge used to tell it apart from a catalog request. The provider now adds that metadata itself (`SESSION_OPEN_META`); without it, a session created in Paseo got a local catalog session and every prompt failed.
- Paseo keeps chat history itself and serves a timeline read without starting the agent's provider session. Discovery loaded a stored agent by listing its commands, which started the session on every supported host until Paseo 0.23. Paseo 0.23 answers a command listing from cached commands without loading the agent, so discovery refreshes an agent that Paseo stores as closed, which loads it on every supported host, and lists commands only for agents that are not closed, which leaves a loaded agent as it is.

The bridge rejects an unsupported Grok release twice: the provider status reports it (`grok --version`), and the ACP `initialize` answer is turned into an error naming the requirement, in case the configured binary and a running leader differ.

## What the live test does

`tests/grok-live.test.ts` runs the released Paseo server in-process with the plugin installed through Paseo's public plugin API, and the real Grok Build executable (`GROK_BIN`, else `grok` on `PATH`). Grok runs in a throwaway `GROK_HOME` whose only models are custom models pointing at a local fake OpenAI-compatible server (`tests/fixtures/model-server.ts`), so no Grok account, API key or network model is involved. A small ACP client (`tests/fixtures/acp-client.ts`) on `grok agent --leader stdio` stands in for the terminal window; it is the same leader protocol a `grok --leader` window uses.

The test asserts, in order:
1. A session the terminal created is imported automatically into its own workspace in the session's directory, titled after the session, with its history in the timeline.
2. A slow prompt sent by the terminal shows as a running turn in Paseo (`grok-turn:<prompt id>`), its prompt and reply appear in the timeline, and the turn ends.
3. A message sent through Paseo runs in the same Grok session, and the terminal receives the reply.
4. Paseo's model list contains Grok's models; picking one in Paseo changes the terminal's session, and a model picked in the terminal shows in Paseo.
5. Stopping in Paseo cancels a turn the terminal started (`stopReason: cancelled`).
6. After Paseo closes the agent, discovery loads it again and a terminal turn shows as running.
7. Paseo's catalog requests did not create extra Grok sessions.
8. After Paseo disconnects and stops, the terminal can still prompt in the session.

`tests/grok-commands-live.test.ts` uses the same setup (`tests/fixtures/live.ts`) and sends slash commands through Paseo's client API, asserting:
1. Paseo's command list for the agent contains Grok's advertised commands and the bridge's.
2. `/help` and a terminal-only command (`/theme`) are answered in Paseo without a model call.
3. `/model` lists the models; `/model Local B` (a display name) switches the shared session: the terminal receives the config update and Paseo shows the model.
4. `/btw` sends the earlier conversation as context, and a later terminal prompt does not carry the side question in its history.
5. `/btw` sent with steering while a terminal turn runs is answered without cancelling that turn (`stopReason: end_turn`).
6. `/session-info` runs natively in Grok without a model call.

`tests/grok-paseo-created-live.test.ts` starts the session from Paseo instead, as the app's new-agent button does, and asserts:
1. Paseo creates a Grok session on the leader and runs a message in it.
2. `/session-info` shows the session ID.
3. Grok lists the session, and the terminal joins it with `session/load` and sees its history (what `grok --leader -r <ID>` does).
4. A terminal turn on that session shows in Paseo as a running turn and its reply reaches the timeline.
5. A later Paseo message reaches the terminal, with neither side closed.
6. Discovery does not import the Paseo-created session a second time.

`tests/grok-follow-live.test.ts` runs twice, with Grok's default config and with `[features] shared_daemon = true`. It uses a model that streams reasoning before each reply and asserts that every turn reaches the Paseo timeline as user message, reasoning and reply, in order:
1. A first terminal prompt, a Paseo message and a later terminal prompt, all through the leader.
2. Two more prompts from a second `grok agent stdio` process without `--leader` that loads the same session, as a plain `grok` window does; with `shared_daemon` it also sets `GROK_SHARED_DAEMON=1` and has an environment of its own. Grok shares the daemon only for hosted models and matching environments, so this window runs on its own; the leader never streams its turns, and Paseo follows them from the session log, with at most one warning notice.
3. `/bridge` reports the leader socket and the entries followed from the session log.

The tests are skipped when no `grok` executable is found. `pnpm package:smoke` runs them again against the packed plugin.

## Manual end-to-end check

Run with a real `grok --leader` TUI in tmux, the same fake-model Grok home and standalone Paseo daemons started with the official `@getpaseo/cli` (0.16.0, 0.16.2 and 0.17.0):
- `paseo plugin install <checkout>`; `paseo provider ls` lists **Grok Terminal** as available.
- A prompt typed in the TUI is imported, titled, and shown by `paseo logs`.
- `paseo send` runs in the session and the TUI shows the prompt and reply.
- A later TUI prompt appears live in `paseo logs`; Grok's generated title is copied to the agent.
- `paseo run --provider grok-terminal` creates a new session on the leader, which discovery does not import a second time.
- After `paseo daemon stop`, the TUI keeps working in the session.
- Under 0.17.0 the plugin logs the tentative-host warning and works the same.
- With `[features] shared_daemon = true` and a plain `grok` TUI (0.17.1 daemon), later prompts with reasoning and replies appear in `paseo logs`, and `/bridge` lists the session log with its followed entries.
- Slash commands through `paseo send` (0.16.2 and 0.17.0 daemons): `/help`, `/btw` (also with `--behavior steer` during a TUI turn, which keeps running), `/model` and a rejected `/theme`; the TUI shows model changes.

## Unit tests

| Area                     | File                                                                                                          | Covers                                                                                                                                                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stream rewriting         | `tests/interceptor.test.ts`                                                                                   | Local catalog answers, swallowed `session/close`, MCP-free load, version rejection and warnings, message IDs, replayed user messages, foreign turns, hidden Grok prompts, own-prompt matching, titles                                                            |
| Stream transport         | `tests/stream.test.ts`                                                                                        | Pass-through, local replies, non-JSON output, unexpected exit with stderr, missing executable, bridge requests with hidden answers, notification listeners, hidden sessions                                                                                      |
| Provider wrapper         | `tests/provider.test.ts`                                                                                      | Native settings kept on attach, synthetic turns and user messages, failure on detach, turn already running at attach, title routing, back-to-back turns, steering capability, command list, local command turns, `/btw` as its own turn or beside a running turn |
| Slash commands           | `tests/commands.test.ts`, `tests/command-runner.test.ts`                                                      | Parsing, routing precedence, rejection and help texts, model resolution; each bridge command against a fake Grok stream, and failures as replies                                                                                                                 |
| Models                   | `tests/models.test.ts`                                                                                        | Tolerant model-state parsing, synthesized config options, catalog enrichment                                                                                                                                                                                     |
| Session log              | `tests/session-log.test.ts`                                                                                   | Update keys, skipping entries that arrived live, missed turns with their prompts, the one-time notice, log path, start at the log's end, grace period, torn lines, one turn per poll, warning for a missing log                                                  |
| Diagnostics              | `tests/diagnostics.test.ts`                                                                                   | `/bridge`: leader socket of a launch, sockets, environment without values of other variables, session log, missing log                                                                                                                                           |
| Discovery                | `tests/discovery.test.ts`, `tests/session-workspace.test.ts`                                                  | Handle matching, import and reload, archived workspaces, isolated failures, polling with backoff, stable workspace IDs and titles                                                                                                                                |
| Titles, launch, versions | `tests/title-sync.test.ts`, `tests/launch.test.ts`, `tests/versions.test.ts`, `tests/login-shell-env.test.ts` | Debounced titles, launch arguments and status diagnostics, version policy, login shell variables added only when `PASEO_BRIDGE_GROK_SHELL_ENV=1`                                                                                                                 |

## Checking a new release

For a new **Grok Build** release:
1. Run the live test against it: `GROK_BIN=/path/to/grok pnpm vitest run tests/grok-live.test.ts`. Releases are downloadable as `https://x.ai/cli/grok-<version>-linux-x86_64`.
2. If it passes, raise `GROK_TESTED_VERSION` and run `pnpm verify`.
3. If it fails, keep the constant. Users on the new release get the tentative warning while the bridge keeps working as far as Grok allows.

What tends to break, and how it shows:
- **Vendor notifications renamed** (`_x.ai/queue/changed`, `_x.ai/session/prompt_complete`, `_x.ai/sessions/changed`): terminal turns no longer show as running in Paseo; their messages still appear.
- **`initialize._meta.modelState` reshaped**: Paseo's catalog falls back to Paseo's generic ACP behaviour; model lists may be empty or create a temporary Grok session.
- **Leader flags or socket changes**: the provider fails to start; the plugin log shows Grok's stderr.
- **`session/list` changes**: nothing is imported.
- **Session log moved or reshaped** (`$GROK_HOME/sessions/<encoded cwd>/<session>/updates.jsonl`, entries keyed by `_meta.eventId` and `_meta.agentTimestampMs`): turns from a terminal without `--leader` stop appearing in Paseo after the import; leader turns are unaffected. A changed key format shows as duplicated messages.
- **Extension methods renamed or reshaped** (`_x.ai/btw`, the `reasoning_effort` and `model` config options): that bridge command replies with Grok's error in Paseo (for example `/btw failed: Method not found`); everything else keeps working. If Grok starts advertising a command of the same name, Grok's version runs instead.
- **New terminal commands**: reach Grok as text until they are added to `TERMINAL_COMMANDS` in `src/commands.ts`.

For a new **Paseo** release:
1. Bump the four `@getpaseo/*` dependencies together, run `pnpm install`, then `pnpm verify`.
2. If everything passes, raise `PASEO_TESTED_VERSION`. Until then the plugin logs the tentative warning on that host.
3. `src/paseo-client.ts` imports two server modules by path (home, pid lock); check those paths still exist after a bump.

## Not covered

- Hosted Grok models with a real Grok account, and with them Grok's shared background service (the daemon route, `$GROK_HOME/leader.sock.daemon`) that `[features] shared_daemon = true` and `--leader` share between windows. Local models always run on their own; `/bridge` shows which applies on a real machine.
- Tool permission requests across clients.
- macOS and Windows.
- The Paseo mobile and desktop apps; the checks use the Paseo client API and CLI.
