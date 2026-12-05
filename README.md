# paseo-bridge-grok

Attach terminal-started [Grok Build](https://x.ai/cli) sessions to unmodified [Paseo](https://github.com/getpaseo/paseo). The terminal and Paseo drive the same native Grok session: prompts and replies from either side show up in both, and closing one side leaves the other attached.

The package is a Paseo plugin. It supplies a **Grok Terminal** provider (`grok-terminal`) and a discovery loop that runs inside the Paseo daemon. Grok Build does the work itself; the bridge only connects Paseo to it. No shell wrapper, screen scraping or second execution engine is involved.

## How it works

Grok Build can run one shared background process per Grok home, the _leader_ (`$GROK_HOME/leader.sock`). Every Grok window or ACP client started with `--leader` attaches to it, and all of them see the same live session: streamed replies, model changes, the running prompt, titles.
- **Provider.** Paseo's own ACP client talks to `grok agent --leader stdio`, so a Paseo agent is just another client of the terminal's leader. A thin stream layer adapts Grok's behaviour to Paseo:
  - turns started in the terminal are reported to Paseo as running turns, with their prompt text, from Grok's queue notifications (plain ACP only reports a client's own turns);
  - Paseo detaching never sends `session/close`, because Grok's leader closes a session for every client at once; only the Paseo process ends;
  - Paseo's catalog requests are answered from the model list Grok reports at startup instead of creating throwaway Grok sessions;
  - streamed messages get stable IDs per prompt, so separate turns do not merge in the timeline;
  - attaching keeps the session's own model, reasoning effort and tools; Paseo's defaults and MCP servers are not pushed onto a terminal session.
- **Discovery.** Every few seconds the plugin asks Paseo for Grok sessions that are not yet attached and imports them. Each session gets its own Paseo workspace in the session's directory, titled after Grok's session title, so it has its own sidebar entry. Title changes in Grok are copied to the agent and its workspace.

## Requirements

- **Paseo 0.16.0 or newer** on the machine that runs Grok Build. Verified: 0.16.2, 0.17.1 and 0.19.1. Newer releases are accepted tentatively and log a one-time warning (`Paseo host ... is newer than the tested range ...; continuing tentatively`).
- **Grok Build 1.0.60 or newer.** Verified: 1.0.60 through 1.0.97. Newer releases are accepted tentatively with a one-time warning; older releases are rejected with a clear message (1.0.55 and earlier lack what discovery needs).
- Node.js 22 or newer and pnpm, which Paseo uses to build the plugin.
- Linux. macOS should work the same way but has not been tested; Windows has not been tested.

## Install

1. Install and sign in to Grok Build, if not done yet:

   ```sh
   curl -fsSL https://x.ai/cli/install.sh | bash
   grok login
   ```

2. Enable plugins in Paseo (root setting `pluginsEnabled` in `$PASEO_HOME/config.json`, default `~/.paseo/config.json`), then install the plugin from GitHub:

   ```sh
   paseo daemon config set pluginsEnabled true
   paseo daemon reload
   paseo plugin install github:Konfekt/paseo-bridge-grok
   paseo plugin ls
   ```

   Paseo asks you to trust the plugin: its server code runs with the daemon's permissions. It prepares the checkout with `pnpm install --frozen-lockfile` and `pnpm build` and logs the output in `$PASEO_HOME/daemon.log`. `paseo provider ls` should now list **Grok Terminal** as `available`.

3. Make the terminal use Grok's shared leader. Either start Grok with the flag:

   ```sh
   grok --leader
   ```

   or make it the default in `~/.grok/config.toml` (or with `GROK_SHARED_DAEMON=1`), which is equivalent to `--leader` in every window:

   ```toml
   [features]
   shared_daemon = true
   ```

   Grok applies `shared_daemon` with caveats: it only affects windows whose model turns go to Grok's hosted backend (signed in with a Grok account), not windows on `XAI_API_KEY` or a custom model; `[cli] use_leader = false` overrides it, and `--no-leader` keeps one window out. A window shares the leader's daemon only when started with the same model route, starting model, `GROK_CONFIG_PATH` file and environment as the leader, and otherwise silently runs its own. The leader may be started by the bridge, with the Paseo daemon's environment and the login shell's variables it lacks (see [API keys and MCP servers](#api-keys-and-mcp-servers)), so start the Paseo daemon from the same shell environment as your terminals, or start a terminal before Paseo opens the session.

   A window that does not run on the leader still works on its own and its sessions are still imported. Paseo follows its turns from Grok's session log, but messages from Paseo run in a copy of the session that the window does not see; see [Troubleshooting](#troubleshooting).

To install from a local checkout instead:

```sh
pnpm install --frozen-lockfile
pnpm build
paseo plugin install "$PWD"
```

## Update

```sh
paseo plugin update paseo-bridge-grok --yes
```

`paseo plugin update paseo-bridge-grok --check` shows whether an update is available. For a local checkout, pull, run `pnpm install --frozen-lockfile && pnpm build`, then `paseo plugin reload paseo-bridge-grok`.

Update Grok Build itself with `grok update` (or its automatic updates). Restart running Grok windows afterwards; `grok leader kill` stops an old leader so the next window starts the new release.

## Usage

Start `grok --leader` in a project and send a first prompt. Within a few seconds the session appears in Paseo as **Grok Terminal** in its own workspace, with its history.

| Action                                    | Result                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------- |
| Prompt in the terminal                    | Paseo shows the prompt, marks the agent running, streams the reply and marks it idle.       |
| Send a message in Paseo                   | Grok runs it in the same session; the terminal shows the prompt and the reply.              |
| Pick a model or effort in Paseo           | Grok switches the shared session; the terminal shows the new model. The reverse also works. |
| Stop in Paseo                             | Cancels the running prompt, also one the terminal started.                                  |
| Rename the session in Grok                | The Paseo agent and its workspace take the new title.                                       |
| Close the terminal                        | The session stays attached in Paseo and keeps working there.                                |
| Close Paseo or the plugin                 | The terminal keeps its session.                                                             |
| Archive the agent or workspace in Paseo   | The session is not imported again.                                                          |
| Create a **Grok Terminal** agent in Paseo | Starts a Grok session on the leader; see [below](#sessions-started-in-paseo).               |

### Sessions started in Paseo

A session can start on either side, and both sides stay usable at the same time; neither has to be closed for the other to continue. A **Grok Terminal** agent created in Paseo, for example in the Android app, is an ordinary Grok session on the same leader:

```
 Paseo app --- new Grok Terminal agent ---\
                                           +-- Grok leader -- one live session
 grok --leader -r <session ID or title> --/
```

After its first message, continue it at the computer with `grok --leader -r <session ID or title>`, or pick it from `/resume` in a `grok --leader` window. `/status` in Paseo shows the session ID; Paseo's agent title is Grok's session title. The terminal joins the running session with its history, its turns show live in Paseo, and messages from Paseo keep running in it. Discovery recognises the session and does not import it a second time. Grok lists and resumes a session only once it has a message, so send the first prompt before switching.

Discovery imports sessions active in the last 24 hours. Change the window with the environment variable `PASEO_BRIDGE_GROK_LOOKBACK_HOURS` on the Paseo daemon, or import older sessions once:

```sh
node <plugin directory>/server/cli.js once --hours 720
```

`<plugin directory>` is the `DIRECTORY` column of `paseo plugin ls`, for a GitHub install `$PASEO_HOME/plugins/paseo-bridge-grok/<id>/checkout`. `--paseo-home PATH` selects another Paseo home.

### Another Grok home or binary

Paseo starts Grok with its own environment. If Grok is not on the daemon's `PATH`, or the terminal uses another `GROK_HOME`, add a provider override to `$PASEO_HOME/config.json` and run `paseo daemon reload`:

```json
{
  "agents": {
    "providers": {
      "grok-terminal": {
        "command": ["/home/me/.grok/bin/grok"],
        "env": { "GROK_HOME": "/home/me/.grok" }
      }
    }
  }
}
```

Global Grok options can follow the binary, for example `["grok", "--leader-socket", "/path/leader.sock"]`; the bridge appends `agent --leader stdio`. A command that already contains `agent` is used unchanged.

### API keys and MCP servers

Grok's MCP servers run in the leader and get its environment. When a session is opened in Paseo, for example on Android, before any terminal started the leader, the bridge starts it, and a Paseo daemon started as a service, at login or by another program lacks what terminals get from the shell's startup files, such as `CONTEXT7_API_KEY` or `PATH` entries for `npx`. The bridge therefore runs the login shell (`$SHELL -i -l -c`) once, as editors do, and starts Grok with the variables it sets that Paseo's provider environment lacks, appending its missing `PATH` entries. Paseo's values, including the provider `env` above, win. Put keys where a login shell reads them, such as `~/.zshrc` or `~/.profile`; variables set only in a terminal emulator's configuration are not seen. The shell's environment is read once per plugin start, so run `paseo daemon restart` after changing it, and `grok leader kill` so a leader started without it exits. If the shell fails or takes more than 10 seconds, Grok starts with Paseo's environment and the plugin log says why. Set `PASEO_BRIDGE_GROK_SHELL_ENV=0` in the provider `env` to skip it. Paseo itself still looks up the `grok` executable on the daemon's `PATH`, so a Grok outside it needs the `command` override above.

Grok, its home and the Paseo daemon must be on the same machine. For a remote machine, install Paseo and this plugin there and add that daemon as a host in the Paseo app.

## Slash commands

Paseo's command menu lists Grok's own commands and the bridge's. Type `/help` in Paseo for the list that applies to the session.

| Command                          | Handled by | What it does                                                                                                                                                                                          |
| -------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commands Grok advertises         | Grok       | Run natively, for example `/compact`, `/context`, `/session-info`, `/always-approve`, `/goal`, `/loop`.                                                                                               |
| `/status`, `/info`               | Grok       | Run as `/session-info`.                                                                                                                                                                               |
| `/btw <question>`                | Bridge     | Asks Grok a side question with the session as context. The answer shows in Paseo and stays out of the conversation.                                                                                   |
| `/model [model] [effort]` (`/m`) | Bridge     | Lists the session's models, or switches model (ID or name) and optionally reasoning effort. The terminal follows.                                                                                     |
| `/effort [level]`                | Bridge     | Shows or sets the reasoning effort of the current model.                                                                                                                                              |
| `/rename <title>`                | Bridge     | Renames the Grok session; the terminal, the agent and its workspace take the title.                                                                                                                   |
| `/recap`                         | Bridge     | Grok's one-sentence summary of the session.                                                                                                                                                           |
| `/plan [task]`, `/plan off`      | Bridge     | Switches the session to Grok's plan mode, and runs the task there if one is given; `/plan off` leaves it.                                                                                             |
| `/fork [title]`                  | Bridge     | Copies the session into a new Grok session, which Paseo lists as a new agent.                                                                                                                         |
| `/new <prompt>` (`/clear`)       | Bridge     | Starts a new Grok session in the same folder with the prompt; Paseo lists it as a new agent.                                                                                                          |
| `/usage [turn]` (`/cost`)        | Bridge     | Shows the session's token usage in total and per turn, from `grok usage <session>`. No model call.                                                                                                    |
| `/export [file]`                 | Bridge     | Writes the transcript as Markdown to a new file, by default `grok-session-<ID>.md` in the session's folder (`grok export`).                                                                           |
| `/bridge`                        | Bridge     | Shows how the bridge reaches the session: Grok home, leader and shared daemon sockets, leader settings, its environment, the session log it follows, and the Grok windows that have the session open. |
| `/help`                          | Bridge     | Lists the commands available in Paseo.                                                                                                                                                                |
| Other Grok commands              | Rejected   | Answered in Paseo with a note that the command only works in the Grok terminal, and what to use instead. Nothing is sent to Grok.                                                                     |

Grok's own commands always take precedence: a command Grok starts offering to Paseo in a later release runs natively, even if the bridge has one of the same name. Commands Grok only offers in its terminal are recognised from a built-in list and from the command reference Grok installs (`$GROK_HOME/docs/user-guide`), so terminal commands added later are rejected clearly as well. Text such as `/usr/bin/env is missing` is sent as a normal message.

Limits of the bridge commands:
- `/new` and `/fork` cannot move the current agent to another session; Paseo shows the new session as a separate agent within a few seconds. `/new` needs a prompt because Grok lists a session only once it has a message; Paseo's new-agent button starts an empty one.
- `/rename --auto`, `/remember`, `/resume`, `/copy` and the other terminal commands are rejected; `/resume` explains how to continue the session in a terminal, `/copy` points to Paseo's copy action. `/export` refuses a file name that is taken, as Grok does. `/usage` without a session ID (the plan's limit) remains a terminal command (`grok usage`).
- While a turn runs, Paseo interrupts it before sending, unless **Settings → Default send** is **Steer** (or `paseo send --behavior steer`). With steering, `/btw`, `/recap`, `/rename`, `/fork`, `/new`, `/usage`, `/export`, `/bridge`, `/help` and rejected commands are answered beside the running turn; commands that change the session (`/model`, `/effort`, `/plan`) are not, so Paseo interrupts the turn as usual.

## Troubleshooting

- **Grok Terminal is `unavailable`.** `paseo provider ls` shows the reason. _Executable not found_: install Grok Build or set `command` as above. _Grok Build 1.0.60 or newer is required_: run `grok update`.
- **Nothing is imported.** Send a first prompt: Grok does not list a session before it has a message. Check `paseo plugin ls` (status `running`), that `pluginsEnabled` is `true`, and `paseo plugin logs paseo-bridge-grok`. The session must be in the Grok home that Paseo uses (`GROK_HOME`, default `~/.grok`) and active within the lookback window.
- **Paseo warns that another Grok process writes the session.** The terminal is not on the leader. Paseo then follows that terminal's turns (reasoning, replies and tool calls) from Grok's session log with about two seconds of delay, but messages sent from Paseo run in a separate Grok process that the terminal does not see. Close the terminal and resume the session with `grok --leader` (or `grok --leader -r <session>`) to share it live in both directions.
- **`shared_daemon = true` does not share.** Grok applies it only to windows signed in with a Grok account, and a window joins the leader's daemon only with the same model route, starting model, `GROK_CONFIG_PATH` and environment as the leader. Type `/bridge` in Paseo and compare: the leader socket and Grok home must match the terminal's, the listed Grok window should be your terminal, and a growing count of followed entries means the window runs on its own. Restart the terminal from the Paseo daemon's environment, or run `grok leader kill` and start the terminal first so the leader takes its environment.
- **Paseo shows only the first prompt of a session.** Type `/bridge` in Paseo. A missing session log means Grok keeps that session where the bridge cannot follow it; otherwise update the plugin, and reopen the agent so the new provider code loads.
- **The leader refuses to start under a sandbox profile.** Run Grok without the sandbox, or accept separate sessions.
- **Grok asks to sign in from Paseo.** Paseo creates new sessions as the daemon's user with the provider environment; sign in with `grok login` as that user and the same `GROK_HOME`.
- **A version warning in the plugin log.** A Paseo or Grok release newer than the verified range is in use. The bridge keeps working; report problems and pin a verified release if attached sessions misbehave.
- **Diagnostics.** `/bridge` in Paseo, `paseo plugin logs paseo-bridge-grok`, `$PASEO_HOME/daemon.log`, and Grok's own `grok leader list`.

## Limits

- Paseo lists sessions, not running windows. A terminal turn that is already running when Paseo attaches shows as running; one that ran while Paseo was not attached appears in the history.
- Sending a message in Paseo while a terminal turn runs may cancel that turn first, as Paseo does for its own running turns. Wait for the turn to finish, send from the terminal, or use steering for the side commands above.
- Paseo's MCP servers are not attached to terminal sessions; the session keeps the terminal's tools.
- Tool permission requests are answered by the client that sent the prompt; answering a terminal's pending request from Paseo has not been verified.
- Each attached agent keeps one `grok agent` client process (about 70 MB) while Paseo has it open.

## Development

```sh
pnpm install --frozen-lockfile
pnpm format
pnpm verify
```

`pnpm verify` runs Biome, strict type checks, the tests, the build and a package check that installs the packed plugin from a clean copy of the tracked files. The live tests (`tests/grok-live.test.ts`, `tests/grok-commands-live.test.ts`) need a `grok` executable (`GROK_BIN` or `PATH`) and are skipped without one; they use a throwaway Grok home with a local fake model, so no account or network model is needed. See [docs/verification.md](docs/verification.md).

## License

MIT
