import type { GrokCommand } from "./interceptor.js";

/** A slash command typed in Paseo: `/name arguments`. */
export interface SlashCommand {
  name: string;
  args: string;
}

const SLASH = /^\s*\/([A-Za-z][\w-]*)(?:[ \t]+([\s\S]*))?$/;

/**
 * Read a prompt as a slash command. Only a prompt that starts with `/word` followed by
 * whitespace or the end qualifies, so a path such as `/usr/bin/env fails` stays a message.
 */
export function parseSlashCommand(text: string): SlashCommand | null {
  const match = SLASH.exec(text);
  if (!match?.[1]) return null;
  return { name: match[1].toLowerCase(), args: (match[2] ?? "").trim() };
}

/** Commands the bridge carries out itself, because Grok does not advertise them over ACP. */
export interface BridgeCommand {
  name: string;
  aliases: readonly string[];
  description: string;
  argumentHint?: string;
}

export const BRIDGE_COMMANDS: readonly BridgeCommand[] = [
  {
    name: "btw",
    aliases: [],
    description: "Ask a side question about this session; the answer stays out of the conversation",
    argumentHint: "<question>",
  },
  {
    name: "model",
    aliases: ["m"],
    description: "Show the models, or switch this session's model (and reasoning effort)",
    argumentHint: "[model] [effort]",
  },
  {
    name: "bridge",
    aliases: [],
    description:
      "Show how the bridge reaches this session: Grok home, leader and daemon sockets, session log",
  },
  {
    name: "help",
    aliases: [],
    description: "List the commands available here",
  },
];

/**
 * Grok Build terminal commands that have no remote counterpart. Typed in Paseo they would
 * otherwise reach the model as a message. A command missing here still reaches Grok as text,
 * and a command Grok advertises over ACP always runs natively, so the list can only go stale
 * harmlessly.
 */
const TERMINAL_COMMANDS: ReadonlySet<string> = new Set([
  "agents",
  "agents-dashboard",
  "always-approve",
  "auto-review",
  "changelog",
  "compact-mode",
  "config",
  "config-agents",
  "connectors",
  "context-window",
  "copy",
  "dashboard",
  "delete",
  "density",
  "docs",
  "doctor",
  "dream",
  "edit-prompt",
  "exit",
  "expand",
  "find",
  "flush",
  "full",
  "fullscreen",
  "guides",
  "history",
  "home",
  "hooks",
  "howto",
  "imagine",
  "imagine-video",
  "import-claude",
  "jump",
  "login",
  "logout",
  "marketplace",
  "mcps",
  "mem",
  "memory",
  "minimal",
  "ml",
  "models",
  "multiline",
  "onboarding",
  "personas",
  "plan-view",
  "plugins",
  "preferences",
  "prefs",
  "privacy",
  "quit",
  "release-notes",
  "remember",
  "resume",
  "rewind",
  "sessions",
  "settings",
  "show-plan",
  "skills",
  "t",
  "theme",
  "timeline",
  "timestamps",
  "tour",
  "tutorial",
  "undo",
  "view-plan",
  "vim-mode",
  "welcome",
  "workflows",
]);

export type CommandRoute =
  | { kind: "grok"; text: string }
  | { kind: "bridge"; command: BridgeCommand; args: string }
  | { kind: "terminal"; name: string }
  | { kind: "message" };

/**
 * Decide who handles a typed slash command. Grok's own advertised commands always win, so a
 * command Grok starts offering over ACP in a later release runs natively.
 */
export function routeCommand(
  command: SlashCommand,
  advertised: readonly GrokCommand[] | null,
): CommandRoute {
  const native = new Set((advertised ?? []).map((entry) => entry.name.toLowerCase()));
  if (native.has(command.name)) return { kind: "grok", text: "" };
  const bridge = BRIDGE_COMMANDS.find(
    (entry) => entry.name === command.name || entry.aliases.includes(command.name),
  );
  if (bridge) return { kind: "bridge", command: bridge, args: command.args };
  if (TERMINAL_COMMANDS.has(command.name)) return { kind: "terminal", name: command.name };
  return { kind: "message" };
}

export function terminalOnlyText(name: string): string {
  return `/${name} only works in the Grok terminal, so the bridge did not send it to Grok. Run it in a \`grok --leader\` window on the same session.`;
}

export function helpText(advertised: readonly GrokCommand[] | null): string {
  const native = new Set((advertised ?? []).map((entry) => entry.name.toLowerCase()));
  const line = (name: string, hint: string | undefined, description: string) =>
    `- \`/${name}${hint ? ` ${hint}` : ""}\` — ${description}`;
  const sections = [
    "**Grok commands**",
    ...(advertised?.length
      ? advertised.map((entry) => line(entry.name, entry.hint, entry.description))
      : ["- (Grok has not listed its commands for this session yet)"]),
    "",
    "**Bridge commands**",
    ...BRIDGE_COMMANDS.filter((entry) => !native.has(entry.name)).map((entry) =>
      line(entry.name, entry.argumentHint, entry.description),
    ),
  ];
  const terminalOnly = [...TERMINAL_COMMANDS].filter((name) => !native.has(name)).sort();
  if (terminalOnly.length)
    sections.push(
      "",
      `**Terminal only** (rejected here): ${terminalOnly.map((name) => `/${name}`).join(", ")}`,
    );
  return sections.join("\n");
}

interface SelectOption {
  value: string;
  name: string;
}

function selectOptions(option: Record<string, unknown> | undefined): SelectOption[] {
  const options = option?.["options"];
  if (!Array.isArray(options)) return [];
  return options.flatMap((entry) => {
    const value = (entry as { value?: unknown }).value;
    const name = (entry as { name?: unknown }).name;
    return typeof value === "string"
      ? [{ value, name: typeof name === "string" ? name : value }]
      : [];
  });
}

export function configOption(
  options: readonly Record<string, unknown>[],
  id: string,
): Record<string, unknown> | undefined {
  return options.find((option) => option["id"] === id);
}

/** The models and efforts the session offers, as a readable list. */
export function modelListText(options: readonly Record<string, unknown>[]): string {
  const model = configOption(options, "model");
  const models = selectOptions(model);
  if (!models.length) return "Grok has not reported this session's models yet.";
  const current = model?.["currentValue"];
  const effort = configOption(options, "reasoning_effort");
  const lines = models.map(
    (entry) =>
      `- \`${entry.value}\`${entry.name !== entry.value ? ` (${entry.name})` : ""}${entry.value === current ? " — current" : ""}`,
  );
  const efforts = selectOptions(effort);
  if (efforts.length)
    lines.push(
      "",
      `Reasoning effort: ${efforts.map((entry) => (entry.value === effort?.["currentValue"] ? `**${entry.value}**` : entry.value)).join(", ")}`,
    );
  return ["**Models**", ...lines, "", "Switch with `/model <model> [effort]`."].join("\n");
}

const normalized = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Resolve `/model` arguments to a model and optional effort, as Grok's terminal does: a model
 * ID or display name (case-insensitive, may contain spaces), optionally followed by an effort.
 */
export function resolveModelArgs(
  options: readonly Record<string, unknown>[],
  args: string,
): { model: string; effort?: string } | { error: string } {
  const models = selectOptions(configOption(options, "model"));
  if (!models.length) return { error: "Grok has not reported this session's models yet." };
  const find = (text: string) => {
    const wanted = normalized(text);
    return models.find(
      (entry) => normalized(entry.value) === wanted || normalized(entry.name) === wanted,
    );
  };
  const whole = find(args);
  if (whole) return { model: whole.value };
  const words = args.trim().split(/\s+/);
  const last = words.pop();
  const withoutLast = find(words.join(" "));
  if (withoutLast && last) return { model: withoutLast.value, effort: last.toLowerCase() };
  return {
    error: `Unknown model "${args}". Available: ${models.map((entry) => entry.value).join(", ")}.`,
  };
}
