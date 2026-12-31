import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHostClient } from "@getpaseo/client/node";
// FALLBACK: Paseo's daemon-control export pulls createRequire(import.meta.url)
// into its CommonJS plugin bundle. Import the pinned owning modules until that export is bundle-safe.
import { resolvePaseoHome } from "../node_modules/@getpaseo/server/dist/server/server/paseo-home.js";
import {
  getPidLockInfo,
  isPidLockOwnerRunning,
} from "../node_modules/@getpaseo/server/dist/server/server/pid-lock.js";
import type { AttachedAgent, DiscoveryClient } from "./discovery.js";
import { PROVIDER_ID } from "./ids.js";
import { cachesCommands, isAgentOpen, markRefreshed } from "./open-agents.js";
import {
  importIntoSessionWorkspace,
  sessionWorkspaceTitle,
  WORKSPACE_LABEL,
} from "./session-workspace.js";
import { warnTentativePaseo } from "./versions.js";

const DIRECTORY_PAGE_SIZE = 200;
const MAX_DIRECTORY_PAGES = 100;
const MAX_DISCOVERED_SESSIONS = 200;
const CONNECTION_TIMEOUT_MS = 10_000;

interface PaseoHostConnection {
  discovery: DiscoveryClient;
  /** Show Grok's session title on the agent and on the workspace the bridge created for it. */
  setTitle(agentId: string, title: string): Promise<void>;
  close(): Promise<void>;
}

/** How to reach the local Paseo daemon: its private owner endpoint, else the listener. */
export function paseoHostTarget(
  instance: { listen: string | null; ownerEndpoint?: string },
  paseoHome: string,
): { connection: string; legacyLocalCredential?: string } | null {
  const owner = instance.ownerEndpoint;
  if (owner) return { connection: owner.startsWith("\\\\.\\pipe\\") ? owner : `unix://${owner}` };
  if (!instance.listen) return null;
  const credential = readLegacyLocalCredential(paseoHome);
  return credential
    ? { connection: instance.listen, legacyLocalCredential: credential }
    : { connection: instance.listen };
}

function readLegacyLocalCredential(paseoHome: string): string | undefined {
  try {
    const token = readFileSync(join(paseoHome, "local-credential"), "utf8").trim();
    return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Connect to the Paseo daemon of `home` the way Paseo's CLI does: its address comes from
 * `paseo.pid`: the owner endpoint of Paseo 0.22 and newer, else any TCP or Unix-socket listener
 * with the local credential file, so no password is configured.
 */
export async function connectPaseoHost(
  home?: string,
  signal?: AbortSignal,
): Promise<PaseoHostConnection> {
  const paseoHome = resolvePaseoHome(home ? { PASEO_HOME: home } : process.env);
  signal?.throwIfAborted();
  const instance = await getPidLockInfo(paseoHome);
  signal?.throwIfAborted();
  if (!instance || !isPidLockOwnerRunning(instance))
    throw new Error(`Paseo is not running for ${paseoHome}`);
  const target = paseoHostTarget(instance, paseoHome);
  if (!target) throw new Error(`Paseo is not ready for ${paseoHome}`);
  const client = createHostClient(target.connection, {
    clientId: randomUUID(),
    clientType: "cli",
    ...(target.legacyLocalCredential
      ? { legacyLocalCredential: target.legacyLocalCredential }
      : {}),
    connectTimeoutMs: CONNECTION_TIMEOUT_MS,
    reconnect: { enabled: false },
  });
  const abort = () => {
    void client.close();
  };
  signal?.addEventListener("abort", abort, { once: true });
  const close = async () => {
    signal?.removeEventListener("abort", abort);
    await client.close();
  };
  try {
    await client.connect();
    signal?.throwIfAborted();
    warnTentativePaseo(client.getLastServerInfoMessage()?.version);
    return {
      close,
      async setTitle(agentId, title) {
        const text = sessionWorkspaceTitle({ title });
        if (!text) return;
        const result = await client.fetchAgent(agentId);
        const agent = result?.agent as
          | { title?: string | null; workspaceId?: string | null; labels?: Record<string, string> }
          | undefined;
        if (!agent) return;
        if (agent.title !== text) await client.updateAgent(agentId, { name: text });
        const workspaceId = agent.labels?.[WORKSPACE_LABEL];
        if (workspaceId && agent.workspaceId === workspaceId)
          await client.setWorkspaceTitle(workspaceId, text);
      },
      discovery: {
        async warmProvider() {
          // Requesting the snapshot makes Paseo load stale provider entries, which
          // connects this provider's runtime and enables its session listing.
          const provider = (await client.getProvidersSnapshot()).entries.find(
            (entry) => entry.provider === PROVIDER_ID,
          );
          if (provider?.status === "error" || provider?.status === "unavailable")
            throw new Error(
              `Grok Terminal provider is ${provider.status}${provider.error ? `: ${provider.error}` : ""}`,
            );
        },
        async sessions(since) {
          const response = await client.fetchRecentProviderSessions({
            providers: [PROVIDER_ID],
            since,
            limit: MAX_DISCOVERED_SESSIONS,
          });
          const providerError = response.providerErrors?.find(
            (error) => error.provider === PROVIDER_ID,
          );
          if (providerError) throw new Error(providerError.message);
          return response.entries;
        },
        async agents() {
          const agents: AttachedAgent[] = [];
          let cursor: string | undefined;
          for (let pageIndex = 0; pageIndex < MAX_DIRECTORY_PAGES; pageIndex++) {
            const response = await client.fetchAgents({
              filter: { includeArchived: true, includeBackground: true },
              page: { limit: DIRECTORY_PAGE_SIZE, ...(cursor ? { cursor } : {}) },
            });
            agents.push(...response.entries.map((entry) => entry.agent as AttachedAgent));
            if (!response.pageInfo.hasMore) return agents;
            const nextCursor = response.pageInfo.nextCursor;
            if (!nextCursor || nextCursor === cursor)
              throw new Error("Paseo directory pagination did not advance");
            cursor = nextCursor;
          }
          throw new Error("Paseo directory page limit reached");
        },
        async importSession(session) {
          const agent = (await importIntoSessionWorkspace(
            {
              importAgent: (input) => client.importAgent(input),
              createWorkspace: (input) => client.createWorkspace(input),
            },
            session,
          )) as AttachedAgent & { title?: string | null };
          // Paseo titles an import after its first prompt; Grok's own title is not always
          // replayed when the session loads.
          const title = sessionWorkspaceTitle({ title: session.title });
          if (title && agent.title !== title)
            await client.updateAgent(agent.id, { name: title }).catch(() => undefined);
          return agent;
        },
        async load(agentId) {
          // Paseo 0.23 answers a command listing from cached commands without loading a stored
          // agent, and after an unclean stop it can store an unloaded agent as idle or failed,
          // not only as closed. An agent this plugin has not opened in this daemon run is not
          // loaded, so refreshing it loads it. Refreshing a loaded agent would reload its
          // session and interrupt a running turn, so opened agents keep the command listing,
          // which leaves them as they are. An agent that did not open is refreshed once.
          const agent = (await client.fetchAgent(agentId))?.agent;
          if (!agent || agent.archivedAt) return;
          // Older hosts load a stored agent when its commands are listed, so they keep that.
          if (
            agent.status !== "closed" &&
            (isAgentOpen(agentId) || !cachesCommands(client.getLastServerInfoMessage()?.version))
          ) {
            const { error } = await client.listCommands(agentId);
            if (error) throw new Error(error);
            return;
          }
          if (agent.status === "closed" || !markRefreshed(agentId)) {
            await client.refreshAgent(agentId);
          }
          return;
        },
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
