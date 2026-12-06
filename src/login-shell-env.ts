import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { userInfo } from "node:os";
import { basename, delimiter, isAbsolute } from "node:path";

/**
 * Opt-in fallback for a Paseo daemon started as a service, at login or by another program,
 * which lacks what a terminal gets from the shell's startup files, such as API keys that MCP
 * servers read and PATH entries for `npx` or `grok`. When `PASEO_BRIDGE_GROK_SHELL_ENV=1`,
 * the login shell's environment is read once, as editors do, and adds what the launch
 * environment lacks. Prefer giving the daemon those variables itself.
 */
const TIMEOUT_MS = 10_000;
const IGNORED = new Set([
  "_",
  "PWD",
  "OLDPWD",
  "SHLVL",
  "ELECTRON_RUN_AS_NODE",
  "ELECTRON_NO_ATTACH_CONSOLE",
]);

function loginShell(env: Record<string, string>): string | null {
  if (env["SHELL"] && isAbsolute(env["SHELL"])) return env["SHELL"];
  try {
    const { shell } = userInfo();
    return shell && isAbsolute(shell) ? shell : null;
  } catch {
    return null;
  }
}

function readShellEnv(shell: string, env: Record<string, string>): Promise<Record<string, string>> {
  const mark = randomUUID().replaceAll("-", "");
  const node = process.execPath;
  if (node.includes("'")) return Promise.reject(new Error(`unquotable Node path ${node}`));
  const command = `'${node}' -p '"${mark}" + JSON.stringify(process.env) + "${mark}"'`;
  const name = basename(shell);
  const flags = name === "csh" || name === "tcsh" ? ["-ic"] : ["-i", "-l", "-c"];
  return new Promise((resolve, reject) => {
    const child = execFile(
      shell,
      [...flags, command],
      {
        env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
        encoding: "utf8",
        timeout: TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
        detached: true,
      } as Parameters<typeof execFile>[2] & { encoding: "utf8" },
      (error, stdout) => {
        const match = new RegExp(`${mark}(\\{.*\\})${mark}`).exec(String(stdout ?? ""));
        if (match?.[1]) resolve(JSON.parse(match[1]) as Record<string, string>);
        else reject(error ?? new Error("no environment in its output"));
      },
    );
    child.stdin?.end();
  });
}

let cached: Promise<Record<string, string> | Error> | undefined;

/**
 * `env` plus, when `PASEO_BRIDGE_GROK_SHELL_ENV=1`, the variables the user's login shell sets
 * that it lacks, with the shell's missing PATH entries appended. The launch environment's
 * values win, so provider `env` settings still apply. The shell runs once per plugin process.
 * Returns `env` unchanged unless that switch is set, on Windows, or when the shell fails,
 * after reporting why through `warn`.
 */
export async function withLoginShellEnv(
  env: Record<string, string>,
  warn: (message: string) => void = () => undefined,
): Promise<Record<string, string>> {
  if (process.platform === "win32" || env["PASEO_BRIDGE_GROK_SHELL_ENV"] !== "1") return env;
  const shell = loginShell(env);
  if (!shell) return env;
  const isFirst = !cached;
  cached ??= readShellEnv(shell, env).catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
  const shellEnv = await cached;
  if (shellEnv instanceof Error) {
    if (isFirst)
      warn(
        `Could not read the environment of ${shell} (${shellEnv.message}); Grok keeps the Paseo daemon's environment.`,
      );
    return env;
  }
  const merged = { ...env };
  for (const [key, value] of Object.entries(shellEnv)) {
    if (merged[key] === undefined && !IGNORED.has(key) && typeof value === "string")
      merged[key] = value;
  }
  const entries = (merged["PATH"] ?? "").split(delimiter).filter(Boolean);
  for (const entry of (shellEnv["PATH"] ?? "").split(delimiter)) {
    if (entry && !entries.includes(entry)) entries.push(entry);
  }
  if (entries.length) merged["PATH"] = entries.join(delimiter);
  return merged;
}
