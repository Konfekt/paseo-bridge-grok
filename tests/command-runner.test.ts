import { expect, test } from "vitest";
import { CommandRunner } from "../src/command-runner.js";
import { BRIDGE_COMMANDS } from "../src/commands.js";
import type { GrokCommand } from "../src/interceptor.js";
import type { GrokStream } from "../src/stream.js";

function fakeStream(answers: Record<string, unknown> = {}) {
  const requests: [string, Record<string, unknown>][] = [];
  const interceptor = {
    nativeSessionId: "s1",
    advertisedCommands: [{ name: "compact", description: "Compress" }] as GrokCommand[],
    configOptions: [
      {
        id: "model",
        currentValue: "a",
        options: [
          { value: "a", name: "A" },
          { value: "b", name: "B" },
        ],
      },
      {
        id: "reasoning_effort",
        currentValue: "high",
        options: [{ value: "low" }, { value: "high" }],
      },
    ] as Record<string, unknown>[],
  };
  const stream = {
    interceptor,
    async request(method: string, params: Record<string, unknown>) {
      requests.push([method, params]);
      const answer = answers[method];
      if (answer instanceof Error) throw answer;
      if (typeof answer === "function") return (answer as (p: unknown) => unknown)(params);
      return answer ?? {};
    },
  };
  return { stream: stream as unknown as GrokStream, requests, interceptor };
}

const command = (name: string) => {
  const found = BRIDGE_COMMANDS.find((entry) => entry.name === name);
  if (!found) throw new Error(name);
  return found;
};
const run = (stream: GrokStream, name: string, args = "") =>
  new CommandRunner(stream, new Set(["theme"])).run(command(name), args);

test("/model lists the models, and switches model and effort", async () => {
  const fake = fakeStream({
    "session/set_config_option": (params: { configId: string }) => ({
      configOptions: params.configId === "model" ? fake.interceptor.configOptions : [],
    }),
  });
  expect((await run(fake.stream, "model")).text).toContain("`a` (A) — current");
  const outcome = await run(fake.stream, "model", "B low");
  expect(outcome.text).toBe("Model set to `b` for this session. Reasoning effort set to low.");
  expect(fake.requests).toEqual([
    ["session/set_config_option", { sessionId: "s1", configId: "model", value: "b" }],
    ["session/set_config_option", { sessionId: "s1", configId: "reasoning_effort", value: "low" }],
  ]);
  expect((await run(fake.stream, "model", "c")).text).toContain('Unknown model "c"');
});

test("/effort shows and validates the level", async () => {
  const fake = fakeStream();
  expect((await run(fake.stream, "effort")).text).toContain("Reasoning effort: high");
  expect((await run(fake.stream, "effort", "max")).text).toContain(
    'Unknown reasoning effort "max"',
  );
  expect(fake.requests).toEqual([]);
});

test("/btw quotes the question and marks the answer as a side answer", async () => {
  const fake = fakeStream({ "_x.ai/btw": { result: { answer: " Teal. " } } });
  const outcome = await run(fake.stream, "btw", "which colour?");
  expect(outcome.text).toBe(
    "> btw: which colour?\n\nTeal.\n\n_Side answer: not added to the conversation._",
  );
  expect(fake.requests).toEqual([["_x.ai/btw", { sessionId: "s1", question: "which colour?" }]]);
});

test("failures become a reply instead of an exception", async () => {
  const fake = fakeStream({ "_x.ai/btw": new Error("Method not found") });
  expect(await run(fake.stream, "btw", "q")).toEqual({
    text: "/btw failed: Method not found",
    error: true,
  });
  expect((await run(fake.stream, "help")).text).toContain(
    "**Terminal only** (rejected here): /theme",
  );
});
