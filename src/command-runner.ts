import {
  type BridgeCommand,
  configOption,
  helpText,
  modelListText,
  resolveModelArgs,
} from "./commands.js";
import { bridgeReport } from "./diagnostics.js";
import { errorMessage } from "./errors.js";
import type { GrokStream } from "./stream.js";

/** The outcome of a bridge command: text to show. */
export interface CommandOutcome {
  text: string;
  error?: boolean;
}

const BTW_TIMEOUT_MS = 10 * 60_000;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** The bridge's own result, which Grok nests as `{ result: ... }` for some extension methods. */
function unwrap(value: unknown): Record<string, unknown> {
  const outer = record(value);
  return "result" in outer ? record(outer["result"]) : outer;
}

function quote(text: string): string {
  return text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

/** Carries out the bridge's slash commands against one attached Grok session. */
export class CommandRunner {
  constructor(
    private readonly stream: GrokStream,
    private readonly terminalCommands: ReadonlySet<string>,
  ) {}

  private get sessionId(): string {
    const native = this.stream.interceptor.nativeSessionId;
    if (!native) throw new Error("No Grok session is attached");
    return native;
  }

  async run(command: BridgeCommand, args: string): Promise<CommandOutcome> {
    try {
      return await this.dispatch(command, args);
    } catch (error) {
      return {
        text: `/${command.name} failed: ${errorMessage(error)}`,
        error: true,
      };
    }
  }

  private async dispatch(command: BridgeCommand, args: string): Promise<CommandOutcome> {
    const reply = (text: string, error = false): CommandOutcome => ({
      text,
      ...(error ? { error } : {}),
    });
    switch (command.name) {
      case "help":
        return reply(helpText(this.stream.interceptor.advertisedCommands, this.terminalCommands));
      case "model":
        return reply(await this.model(args));
      case "effort":
        return reply(await this.effort(args));
      case "btw":
        return this.btw(args);
      case "bridge":
        return reply(
          await bridgeReport({
            launch: this.stream.launch,
            sessionId: this.sessionId,
            cwd: this.stream.interceptor.cwd,
            follow: this.stream.followStatus(),
          }),
        );
      default:
        return reply(`/${command.name} is not implemented.`, true);
    }
  }

  private async setOption(configId: string, value: string): Promise<Record<string, unknown>[]> {
    const result = record(
      await this.stream.request("session/set_config_option", {
        sessionId: this.sessionId,
        configId,
        value,
      }),
    );
    const options = result["configOptions"];
    return Array.isArray(options)
      ? options.map(record)
      : [...this.stream.interceptor.configOptions];
  }

  private async model(args: string): Promise<string> {
    const options = this.stream.interceptor.configOptions;
    if (!args) return modelListText(options);
    const resolved = resolveModelArgs(options, args);
    if ("error" in resolved) return resolved.error;
    const updated = await this.setOption("model", resolved.model);
    const lines = [`Model set to \`${resolved.model}\` for this session.`];
    if (resolved.effort) lines.push(await this.applyEffort(updated, resolved.effort));
    else {
      const effort = configOption(updated, "reasoning_effort")?.["currentValue"];
      if (typeof effort === "string") lines.push(`Reasoning effort: ${effort}.`);
    }
    return lines.join(" ");
  }

  private async applyEffort(
    options: readonly Record<string, unknown>[],
    level: string,
  ): Promise<string> {
    const effort = configOption(options, "reasoning_effort");
    const values = Array.isArray(effort?.["options"])
      ? (effort["options"] as { value?: unknown }[]).flatMap((entry) =>
          typeof entry.value === "string" ? [entry.value] : [],
        )
      : [];
    if (!values.length) return "This model has no reasoning effort setting.";
    if (!values.includes(level))
      return `Unknown reasoning effort "${level}". Available: ${values.join(", ")}.`;
    await this.setOption("reasoning_effort", level);
    return `Reasoning effort set to ${level}.`;
  }

  private async effort(args: string): Promise<string> {
    const options = this.stream.interceptor.configOptions;
    if (!args) {
      const effort = configOption(options, "reasoning_effort");
      if (!effort) return "This model has no reasoning effort setting.";
      return `Reasoning effort: ${String(effort["currentValue"])}. Set it with \`/effort <level>\`.`;
    }
    return this.applyEffort(options, args.trim().toLowerCase());
  }

  private async btw(args: string): Promise<CommandOutcome> {
    if (!args) return { text: "Usage: `/btw <question>`.", error: true };
    const result = unwrap(
      await this.stream.request(
        "_x.ai/btw",
        { sessionId: this.sessionId, question: args },
        BTW_TIMEOUT_MS,
      ),
    );
    const answer = typeof result["answer"] === "string" ? result["answer"].trim() : "";
    return {
      text: `${quote(`btw: ${args}`)}\n\n${answer || "(Grok gave no answer)"}\n\n_Side answer: not added to the conversation._`,
    };
  }
}
