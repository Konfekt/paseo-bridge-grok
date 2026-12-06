import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { shellAgentLaunch } from "../src/launch.js";

test.skipIf(process.platform === "win32")(
  "the login shell's environment is left alone unless PASEO_BRIDGE_GROK_SHELL_ENV=1",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "pbg-shell-env-off-"));
    await writeFile(join(home, ".profile"), "export SHELL_ONLY_KEY=from-profile\n");
    const { env } = await shellAgentLaunch({
      command: "grok",
      args: [],
      env: { HOME: home, SHELL: "/bin/sh", PATH: "/usr/bin:/bin" },
    });
    expect(env["SHELL_ONLY_KEY"]).toBeUndefined();
    expect(env["PATH"]).toBe("/usr/bin:/bin");
  },
);

test.skipIf(process.platform === "win32")(
  "with PASEO_BRIDGE_GROK_SHELL_ENV=1, a launch gets the login shell's variables and PATH, keeping its own values",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "pbg-shell-env-"));
    await writeFile(
      join(home, ".profile"),
      'export SHELL_ONLY_KEY=from-profile\nexport PASEO_SET=from-profile\nexport PATH="$PATH:/opt/from-profile/bin"\n',
    );
    const { env } = await shellAgentLaunch({
      command: "grok",
      args: [],
      env: {
        HOME: home,
        SHELL: "/bin/sh",
        PATH: "/usr/bin:/bin",
        PASEO_SET: "from-paseo",
        PASEO_BRIDGE_GROK_SHELL_ENV: "1",
      },
    });
    expect(env["SHELL_ONLY_KEY"]).toBe("from-profile");
    expect(env["PASEO_SET"]).toBe("from-paseo");
    expect(env["PATH"]?.startsWith("/usr/bin:/bin")).toBe(true);
    expect(env["PATH"]?.split(":")).toContain("/opt/from-profile/bin");
  },
);
