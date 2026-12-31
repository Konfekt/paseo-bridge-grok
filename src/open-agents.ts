import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN_ID, PROVIDER_ID } from "./ids.js";

/**
 * Agents of this provider that this plugin has opened and not seen close, on the daemon run
 * that is current now. Paseo's session-open hook runs before the provider session opens, so an
 * agent is listed while it loads. The list is kept in the plugin's data directory, so a plugin
 * reload finds the agents the daemon still has loaded. After a daemon restart the daemon run
 * differs, the saved list is ignored, and an agent missing here is not loaded, even when Paseo
 * still stores it as idle or failed.
 */
const opened = new Set<string>();
/** Agents discovery already refreshed without seeing them open; not refreshed again until they open. */
const refreshed = new Set<string>();
let file: string | undefined;
let daemon: string | undefined;

function read(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** Identify the daemon run from its lock file, which a restart rewrites. */
function daemonRun(paseoHome: string): string | undefined {
  const lock = read(join(paseoHome, "paseo.pid")) as
    | { pid?: unknown; startedAt?: unknown }
    | undefined;
  return lock && typeof lock.pid === "number" && typeof lock.startedAt === "string"
    ? `${lock.pid} ${lock.startedAt}`
    : undefined;
}

function save(): void {
  if (!file || !daemon) return;
  try {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify({ daemon, opened: [...opened] }));
    renameSync(`${file}.tmp`, file);
  } catch {
    // Without the saved list, a plugin reload forgets which agents are open.
  }
}

/** Load the agents opened earlier in this daemon run. Call before registering the hooks. */
export function restoreOpenAgents(paseoHome: string): void {
  file = join(paseoHome, "plugin-data", PLUGIN_ID, "open-agents.json");
  daemon = daemonRun(paseoHome);
  const saved = read(file) as { daemon?: unknown; opened?: unknown } | undefined;
  if (!daemon || saved?.daemon !== daemon || !Array.isArray(saved.opened)) return;
  for (const id of saved.opened) if (typeof id === "string") opened.add(id);
}

export function noteAgentOpening(provider: string, agentId: string): void {
  if (provider !== PROVIDER_ID) return;
  refreshed.delete(agentId);
  if (opened.has(agentId)) return;
  opened.add(agentId);
  save();
}

export function noteAgentClosed(provider: string, agentId: string): void {
  if (provider !== PROVIDER_ID) return;
  refreshed.delete(agentId);
  if (opened.delete(agentId)) save();
}

export function isAgentOpen(agentId: string): boolean {
  return opened.has(agentId);
}

/** Record that discovery refreshes `agentId`, and report whether it had already done so. */
export function markRefreshed(agentId: string): boolean {
  if (refreshed.has(agentId)) return true;
  refreshed.add(agentId);
  return false;
}

/** Whether the host answers a command listing of a stored agent from its cache (Paseo 0.23). */
export function cachesCommands(version: string | null | undefined): boolean {
  const match = /^v?(\d+)\.(\d+)\./.exec(version ?? "");
  if (!match) return false;
  const major = Number(match[1]);
  return major > 0 || Number(match[2]) >= 23;
}
