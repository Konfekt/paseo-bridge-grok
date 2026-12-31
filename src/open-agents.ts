import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PLUGIN_ID, PROVIDER_ID } from "./ids.js";

/**
 * "open": this plugin has seen the agent start to open and not seen it close. The session-open
 * hook runs before the provider session opens, so loading agents are covered.
 * "refreshed": discovery already refreshed the agent without seeing it open; not repeated until
 * the agent opens or closes.
 * Open agents are saved with the daemon run, so a plugin reload keeps them and a new daemon
 * run starts empty, whatever status Paseo stores for the previous run's agents.
 */
const agents = new Map<string, "open" | "refreshed">();
let file: string | undefined;
let daemon: string | undefined;

function read(
  path: string,
): { pid?: unknown; startedAt?: unknown; daemon?: unknown; opened?: unknown } | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) ?? undefined;
  } catch {
    return undefined;
  }
}

function save(): void {
  if (!file) return;
  try {
    mkdirSync(dirname(file), { recursive: true });
    const opened = [...agents].filter(([, state]) => state === "open").map(([id]) => id);
    writeFileSync(`${file}.tmp`, JSON.stringify({ daemon, opened }));
    renameSync(`${file}.tmp`, file);
  } catch {
    // Without the saved list, a plugin reload forgets which agents are open.
  }
}

export function restoreOpenAgents(paseoHome: string): void {
  const lock = read(join(paseoHome, "paseo.pid"));
  if (!lock) return;
  // A daemon restart rewrites its lock file with a new start time.
  daemon = `${lock.pid} ${lock.startedAt}`;
  file = join(paseoHome, "plugin-data", PLUGIN_ID, "open-agents.json");
  const saved = read(file);
  if (saved?.daemon === daemon && Array.isArray(saved.opened))
    for (const id of saved.opened) if (typeof id === "string") agents.set(id, "open");
}

export function noteAgent(provider: string, agentId: string, open: boolean): void {
  if (provider !== PROVIDER_ID) return;
  const wasOpen = agents.get(agentId) === "open";
  if (open) agents.set(agentId, "open");
  else agents.delete(agentId);
  if (wasOpen !== open) save();
}

export function isAgentOpen(agentId: string): boolean {
  return agents.get(agentId) === "open";
}

/** Record a refresh of an agent that is not open, and report whether it is the first. */
export function firstRefresh(agentId: string): boolean {
  if (agents.has(agentId)) return false;
  agents.set(agentId, "refreshed");
  return true;
}

/** Whether the host answers a command listing of a stored agent from its cache (Paseo 0.23). */
export function cachesCommands(version: string | null | undefined): boolean {
  const match = /^v?(\d+)\.(\d+)\./.exec(version ?? "");
  return !!match && (Number(match[1]) > 0 || Number(match[2]) >= 23);
}
