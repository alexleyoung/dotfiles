/**
 * Model slots, toggled with shift+tab or /mode.
 *
 * - Every slot runs the same lead prompt (modes.json "prompt"), injected into
 *   the system prompt of UI sessions whatever the slot. Slots differ only in
 *   model, so the name says what the model costs rather than what it does.
 * - Switching slots sets that slot's model and thinking level.
 * - Changing the model inside a slot (picker, ctrl+p, /model) saves it as that
 *   slot's model. A thinking-level change sticks to the slot for the rest of
 *   the session only: thinking events are not awaited, so clamping on a model
 *   switch can't be told apart from a user change.
 * - Lead guard: blocks edit/write calls that would make a run touch more than
 *   LEAD_MAX_FILES non-Markdown files or write more than LEAD_MAX_LINES lines,
 *   telling the model to dispatch the impl subagent. /lead-guard toggles it
 *   for the current process.
 * - Inactive without a UI, so subagent and print-mode runs are unaffected.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;
interface Slot {
	model?: string;
	thinking?: ThinkingLevel;
}
interface Config {
	startMode: string;
	prompt?: string;
	modes: Record<string, Slot>;
}
interface SessionState {
	mode: string;
	thinking: Record<string, ThinkingLevel>;
}

const CONFIG_FILE = path.join(os.homedir(), ".omp", "agent", "modes.json");
const STATE_ENTRY = "mode-state";
const PROMPT_SECTION = "lead";
const LEAD_MAX_FILES = 1;
const LEAD_MAX_LINES = 40;

const countLines = (text: string) => (text === "" ? 0 : text.split("\n").length);

function expandHome(file: string): string {
	return file.startsWith("~/") ? path.join(os.homedir(), file.slice(2)) : file;
}

function loadConfig(): Config {
	try {
		const data = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")) as Partial<Config>;
		const modes = data.modes && Object.keys(data.modes).length > 0 ? data.modes : {};
		const startMode = data.startMode && modes[data.startMode] ? data.startMode : Object.keys(modes)[0];
		return { startMode, prompt: data.prompt, modes };
	} catch {
		return { startMode: "", modes: {} };
	}
}

function leadPrompt(promptFile: string | undefined): string | undefined {
	if (!promptFile) return undefined;
	try {
		return fs.readFileSync(expandHome(promptFile), "utf8").trim();
	} catch {
		return undefined;
	}
}

const modelKey = (model: { provider: string; id: string }) => `${model.provider}/${model.id}`;
const shortId = (model: { id: string }) => model.id.split("/").pop() ?? model.id;

function findModel(ctx: ExtensionContext, ref: string) {
	const slash = ref.indexOf("/");
	return slash > 0 ? ctx.modelRegistry.find(ref.slice(0, slash), ref.slice(slash + 1)) : undefined;
}

export default function (pi: ExtensionAPI) {
	let config = loadConfig();
	let mode = "";
	let thinkingPicks: Record<string, ThinkingLevel> = {};
	let active = false;
	let applying = false;
	let guardOn = true;
	let runFiles = new Set<string>();
	let runLines = 0;
	// ctx.model on a shortcut's ctx can lag pi.setModel(), so track the model from model_select.
	let currentModel: { id: string; reasoning?: boolean } | undefined;

	const updateStatus = (ctx: ExtensionContext) => {
		const model = currentModel ? ` · ${shortId(currentModel)}` : "";
		const level = pi.getThinkingLevel();
		const thinking = currentModel?.reasoning ? (level === "off" ? " • thinking off" : ` • ${level}`) : "";
		const guard = guardOn ? "" : " · guard off";
		ctx.ui.setStatus("mode", ctx.ui.theme.fg("mdLink", `${mode}${model}${thinking}${guard}`));
	};

	const applyMode = async (ctx: ExtensionContext, name: string, withModel: boolean) => {
		mode = name;
		if (withModel) {
			const slot = config.modes[name] ?? {};
			const thinking = thinkingPicks[name] ?? slot.thinking;
			const model = slot.model ? findModel(ctx, slot.model) : undefined;
			if (!slot.model) ctx.ui.notify(`${name}: no model configured in modes.json`, "warning");
			else if (!model) ctx.ui.notify(`${name}: unknown model ${slot.model}`, "warning");
			applying = true;
			try {
				if (model && !(await pi.setModel(model))) ctx.ui.notify(`${name}: no credentials for ${slot.model}`, "error");
			} finally {
				applying = false;
			}
			if (thinking) pi.setThinkingLevel(thinking);
		}
		updateStatus(ctx);
	};

	const switchTo = async (ctx: ExtensionContext, name: string) => {
		if (!active || name === mode) return;
		thinkingPicks[mode] = pi.getThinkingLevel();
		config = loadConfig();
		await applyMode(ctx, name, true);
		pi.appendEntry<SessionState>(STATE_ENTRY, { mode, thinking: thinkingPicks });
	};

	const cycle = (ctx: ExtensionContext) => {
		const names = Object.keys(config.modes);
		if (names.length === 0) return;
		return switchTo(ctx, names[(names.indexOf(mode) + 1) % names.length]);
	};

	pi.on("session_start", async (_event, ctx) => {
		active = ctx.hasUI;
		if (!active) return;
		currentModel = ctx.model;
		config = loadConfig();
		const branch = ctx.sessionManager.getBranch();
		const saved = branch
			.filter((e) => e.type === "custom" && e.customType === STATE_ENTRY)
			.map((e) => (e as { data?: SessionState }).data)
			.pop();
		if (saved && config.modes[saved.mode]) {
			thinkingPicks = Object.fromEntries(
				Object.entries(saved.thinking ?? {}).filter(([name]) => name in config.modes),
			);
			await applyMode(ctx, saved.mode, false);
			return;
		}
		thinkingPicks = {};
		const fresh = !branch.some((e) => e.type === "message");
		await applyMode(ctx, config.modes[mode] ? mode : config.startMode, fresh);
	});

	pi.on("model_select", (event, ctx) => {
		currentModel = event.model;
		if (active) updateStatus(ctx);
		if (!active || applying || !config.modes[mode]) return;
		const latest = loadConfig();
		if (!latest.modes[mode]) return;
		latest.modes[mode] = { ...latest.modes[mode], model: modelKey(event.model) };
		fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(latest, null, 2)}\n`);
		config = latest;
	});

	pi.on("thinking_level_select", (_event, ctx) => {
		if (active) updateStatus(ctx);
	});

	pi.on("before_agent_start", (event) => {
		if (!active) return;
		const prompt = leadPrompt(config.prompt);
		const sections = event.systemPromptOptions.sections;
		if (prompt) sections[PROMPT_SECTION] = prompt;
		else delete sections[PROMPT_SECTION];
	});

	pi.on("agent_start", () => {
		runFiles = new Set();
		runLines = 0;
	});

	pi.on("tool_call", (event, ctx) => {
		if (!active || !guardOn) return;
		let input: { path?: unknown; content?: unknown; edits?: unknown };
		let lines: number;
		if (event.toolName === "write") {
			input = event.input as typeof input;
			lines = typeof input.content === "string" ? countLines(input.content) : 0;
		} else if (event.toolName === "edit") {
			input = event.input as typeof input;
			const edits = Array.isArray(input.edits) ? (input.edits as { newText?: unknown }[]) : [];
			lines = edits.reduce((n, e) => n + (typeof e?.newText === "string" ? countLines(e.newText) : 0), 0);
		} else {
			return;
		}
		if (typeof input.path !== "string" || input.path.toLowerCase().endsWith(".md")) return;
		const file = path.resolve(ctx.cwd, expandHome(input.path));
		const files = new Set(runFiles).add(file);
		const total = runLines + lines;
		if (files.size > LEAD_MAX_FILES || total > LEAD_MAX_LINES) {
			const done = runFiles.size > 0 ? ` Files already changed this run: ${[...runFiles].join(", ")}.` : "";
			return {
				block: true,
				reason:
					`Lead guard: this change would touch ${files.size} files / ${total} lines in this run, ` +
					`above the limit of ${LEAD_MAX_FILES} file / ${LEAD_MAX_LINES} lines. Dispatch the impl ` +
					`subagent with a self-contained brief (file paths, constraints, acceptance criteria) ` +
					`instead of writing it yourself.${done} The user can turn this check off with /lead-guard.`,
			};
		}
		runFiles = files;
		runLines = total;
	});

	pi.registerCommand("lead-guard", {
		description: "Toggle the lead guard that blocks large edits (this process only)",
		handler: async (_args, ctx) => {
			guardOn = !guardOn;
			if (active) updateStatus(ctx);
			ctx.ui.notify(`Lead guard ${guardOn ? "on" : "off"}`, "info");
		},
	});

	pi.registerShortcut("shift+tab", {
		description: "Cycle model slot",
		handler: async (ctx) => cycle(ctx),
	});

	pi.registerCommand("mode", {
		description: "Cycle model slot, or switch with /mode <name>",
		getArgumentCompletions: (prefix) =>
			Object.keys(config.modes)
				.filter((v) => v.startsWith(prefix))
				.map((v) => ({ value: v, label: v })),
		handler: async (args, ctx) => {
			const arg = args.trim();
			if (!arg) return cycle(ctx);
			if (!config.modes[arg]) {
				ctx.ui.notify(`Unknown slot ${arg}. Slots: ${Object.keys(config.modes).join(", ")}`, "error");
				return;
			}
			await switchTo(ctx, arg);
		},
	});
}
