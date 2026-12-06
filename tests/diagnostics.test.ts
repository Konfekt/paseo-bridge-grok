import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { bridgeReport, leaderSocketPath } from "../src/diagnostics.js";
import { sessionLogPath } from "../src/session-log.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("diagnostics", () => {
  test("finds the leader socket of a launch", () => {
    const env = { GROK_HOME: "/g" };
    expect(leaderSocketPath({ command: "grok", args: ["agent", "--leader", "stdio"], env })).toBe(
      join("/g", "leader.sock"),
    );
    expect(
      leaderSocketPath({ command: "grok", args: ["--leader-socket", "/s.sock", "agent"], env }),
    ).toBe("/s.sock");
    expect(leaderSocketPath({ command: "grok", args: ["--leader-socket=/t.sock"], env })).toBe(
      "/t.sock",
    );
  });

  test("reports sockets, environment and the session log", async () => {
    const home = mkdtempSync(join(tmpdir(), "pbg-diag-"));
    dirs.push(home);
    writeFileSync(join(home, "leader.sock"), "");
    const log = sessionLogPath(home, "/p", "s1");
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, "{}\n");
    const report = await bridgeReport({
      launch: {
        command: "grok",
        args: ["agent", "--leader", "stdio"],
        env: { GROK_HOME: home, XAI_API_KEY: "secret-value", PATH: "/bin" },
      },
      sessionId: "s1",
      cwd: "/p",
      follow: { path: log, followed: 3 },
    });
    expect(report).toContain(`\`${join(home, "leader.sock")}\` (present)`);
    expect(report).toContain(".daemon` (absent)");
    expect(report).toContain(`GROK_HOME=${home}, GROK_CONFIG_PATH=(unset)`);
    expect(report).toContain("also set: XAI_API_KEY");
    expect(report).not.toContain("secret-value");
    expect(report).toContain("(3 bytes, modified ");
    expect(report).toContain("3 entries followed from it");
  });

  test("says when the session log is missing", async () => {
    const home = mkdtempSync(join(tmpdir(), "pbg-diag-"));
    dirs.push(home);
    const report = await bridgeReport({
      launch: { command: "grok", args: [], env: { GROK_HOME: home } },
      sessionId: "s1",
      cwd: "/p",
      follow: { path: null, followed: 0 },
    });
    expect(report).toContain("(missing; turns of Grok windows outside");
  });
});
