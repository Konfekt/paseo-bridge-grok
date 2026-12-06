import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { GrokLaunch } from "./launch.js";
import { grokHome, sessionLogPath } from "./session-log.js";

/** What `/bridge` reports about the session log follower of an attached stream. */
export interface FollowStatus {
  path: string | null;
  followed: number;
}

export interface BridgeReportInput {
  launch: GrokLaunch;
  sessionId: string;
  cwd: string | null;
  follow: FollowStatus;
}

/** Variables whose values `/bridge` shows; any other Grok or xAI variable shows by name only. */
const SHOWN_VARIABLES = ["GROK_HOME", "GROK_CONFIG_PATH", "GROK_SHARED_DAEMON"] as const;

/** The leader socket a launch connects to: `--leader-socket PATH`, else the home's default. */
export function leaderSocketPath(launch: GrokLaunch): string {
  const index = launch.args.indexOf("--leader-socket");
  const configured = index >= 0 ? launch.args[index + 1] : undefined;
  const inline = launch.args.find((arg) => arg.startsWith("--leader-socket="));
  return (
    configured ??
    inline?.slice("--leader-socket=".length) ??
    join(grokHome(launch.env), "leader.sock")
  );
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

function yesNo(value: boolean): string {
  return value ? "present" : "absent";
}

/**
 * How this stream reaches its Grok session, for `/bridge`: the Grok home and sockets, the
 * environment the bridge starts Grok with, and the session log it follows.
 */
export async function bridgeReport(input: BridgeReportInput): Promise<string> {
  const { launch, sessionId, cwd, follow } = input;
  const env = launch.env;
  const home = grokHome(env);
  const socket = leaderSocketPath(launch);
  const shown = SHOWN_VARIABLES.map((name) => `${name}=${env[name] ?? "(unset)"}`).join(", ");
  const others = Object.keys(env)
    .filter(
      (name) => /^(GROK|XAI)_/.test(name) && !(SHOWN_VARIABLES as readonly string[]).includes(name),
    )
    .sort();
  const lines = [
    "**Bridge diagnostics**",
    `- Grok command: \`${[launch.command, ...launch.args].join(" ")}\``,
    `- Grok home: \`${home}\``,
    `- Leader socket: \`${socket}\` (${yesNo(await exists(socket))})`,
    `- Shared daemon socket: \`${socket}.daemon\` (${yesNo(await exists(`${socket}.daemon`))})`,
    `- Environment: ${shown}${others.length ? `; also set: ${others.join(", ")}` : ""}`,
  ];
  const path = follow.path ?? (cwd ? sessionLogPath(home, cwd, sessionId) : null);
  if (path) {
    const info = await stat(path).catch(() => null);
    lines.push(
      info
        ? `- Session log: \`${path}\` (${info.size} bytes, modified ${info.mtime.toISOString()}); ${follow.followed} entries followed from it`
        : `- Session log: \`${path}\` (missing; turns of Grok windows outside the bridge's leader cannot be followed)`,
    );
  }
  return lines.join("\n");
}
