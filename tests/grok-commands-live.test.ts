import { expect, test } from "vitest";
import { findGrok, startLive } from "./fixtures/live.js";

const grok = findGrok();

test.skipIf(!grok)(
  "slash commands typed in Paseo run in the shared Grok session",
  { timeout: 300_000 },
  async () => {
    if (!grok) return;
    const live = await startLive(grok, "my favourite colour is teal");
    const { client, terminal, sessionId, model } = live;
    try {
      await expect.poll(async () => (await live.agents()).length, { timeout: 30_000 }).toBe(1);
      const agentId = (await live.agents())[0]?.id as string;
      const timeline = () => live.timeline(agentId);
      // Grok also writes background status lines with the model; count only conversation calls.
      const modelCalls = () =>
        model.requests.filter((request) => !JSON.stringify(request).includes("dashboard line"))
          .length;
      const send = async (text: string) => {
        await client.sendMessage(agentId, text);
        await expect.poll(() => live.activeTurn(agentId), { timeout: 60_000 }).toBeNull();
      };

      // Paseo lists Grok's own commands and the bridge's.
      await expect
        .poll(
          async () => (await client.listCommands(agentId)).commands.map((entry) => entry.name),
          {
            timeout: 15_000,
          },
        )
        .toEqual(expect.arrayContaining(["compact", "context", "btw", "model", "bridge", "help"]));

      // /help and terminal-only commands answer in Paseo without a model call.
      let calls = modelCalls();
      await send("/help");
      await expect.poll(timeline, { timeout: 15_000 }).toContain("Bridge commands");
      await send("/theme dark");
      await expect
        .poll(timeline, { timeout: 15_000 })
        .toContain("/theme only works in the Grok terminal");
      expect(modelCalls()).toBe(calls);

      // /model lists and switches the shared session's model.
      await send("/model");
      await expect.poll(timeline, { timeout: 15_000 }).toContain("Switch with");
      const beforeModel = terminal.notifications.length;
      await send("/model Local B");
      await expect
        .poll(() => terminal.streamed(beforeModel), { timeout: 15_000 })
        .toContain('"currentValue":"local-b"');
      await expect
        .poll(async () => (await live.agents())[0]?.runtimeInfo?.model, { timeout: 15_000 })
        .toBe("local-b");

      // /btw answers with the session's context but stays out of the conversation.
      calls = modelCalls();
      await send("/btw which colour did I name?");
      await expect.poll(timeline, { timeout: 60_000 }).toContain("Side answer");
      const btwRequest = JSON.stringify(model.requests.slice(calls));
      expect(btwRequest).toContain("which colour did I name?");
      expect(btwRequest).toContain("teal");
      await terminal.call("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: "next step" }],
      });
      // Some releases' system prompts say "next step", so match the prompt itself.
      const isNextStep = (request: Record<string, unknown>) =>
        Array.isArray(request["messages"]) &&
        (request["messages"] as { role?: unknown; content?: unknown }[]).some(
          (message) =>
            message.role === "user" &&
            typeof message.content === "string" &&
            message.content.includes("<user_query>\nnext step\n</user_query>"),
        );
      const next = JSON.stringify(model.requests.filter(isNextStep));
      expect(next).toContain("next step");
      expect(next).not.toContain("which colour did I name?");

      await expect.poll(() => live.activeTurn(agentId), { timeout: 15_000 }).toBeNull();

      // A side question while the terminal's turn runs leaves that turn running.
      const slow = terminal.call("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: "slow terminal work" }],
      });
      await expect.poll(() => live.activeTurn(agentId), { timeout: 15_000 }).toMatch(/^grok-turn:/);
      await client.sendMessage(agentId, "/btw are you busy?", { activeTurnBehavior: "steer" });
      expect((await slow)["stopReason"]).toBe("end_turn");
      await expect.poll(timeline, { timeout: 60_000 }).toContain("are you busy?");
      await expect.poll(() => live.activeTurn(agentId), { timeout: 15_000 }).toBeNull();

      // Grok's own /session-info runs natively, without a model call.
      calls = modelCalls();
      await send("/session-info");
      await expect.poll(timeline, { timeout: 15_000 }).toContain("local-model-b");
      expect(modelCalls()).toBe(calls);
    } finally {
      await live.stop();
    }
  },
);
