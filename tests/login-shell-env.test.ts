import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { shellAgentLaunch } from "../src/launch.js";

test.skipIf(process.platform === "win32")(
  "a Paseo launch gets the login shell's variables and PATH, keeping its own values",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "pbg-shell-env-"));
    await writeFile(
      join(home, ".profile"),
      'export SHELL_ONLY_KEY=from-profile\nexport PASEO_SET=from-profile\nexport PATH="$PATH:/opt/from-profile/bin"\n',
    );
    const { env } = await shellAgentLaunch({
      command: "grok",
      args: [],
      env: { HOME: home, SHELL: "/bin/sh", PATH: "/usr/bin:/bin", PASEO_SET: "from-paseo" },
    });
    expect(env["SHELL_ONLY_KEY"]).toBe("from-profile");
    expect(env["PASEO_SET"]).toBe("from-paseo");
    expect(env["PATH"]?.startsWith("/usr/bin:/bin")).toBe(true);
    expect(env["PATH"]?.split(":")).toContain("/opt/from-profile/bin");
  },
);
