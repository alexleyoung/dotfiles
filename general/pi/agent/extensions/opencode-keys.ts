/**
 * OpenCode-style keys and model picker.
 *
 * - /model, ctrl+l and ctrl+x m open a picker with Favorites and Budget
 *   sections above the remaining available models. ctrl+f toggles a favorite
 *   and ctrl+b toggles a budget fallback; roles live in
 *   ~/.pi/agent/model-favorites.json.
 * - Subscription/quota failures fall back to the next available Budget model
 *   and automatically restore the primary model after a cooldown.
 * - ctrl+p / shift+ctrl+p in the editor cycle favorites instead of
 *   enabledModels. While autocomplete is open they move the menu instead.
 * - ctrl+x is a leader key as in OpenCode (2s timeout): u undo, r redo,
 *   n new, l sessions, m models, c compact, g tree, e external editor,
 *   y copy last message, enter queue follow-up, s session info, x export,
 *   t cycle thinking level (shift+tab is the mode switch in modes.ts),
 *   b toggle the session sidebar (footer.ts),
 *   q quit.
 * - A typed /reload is redirected to /reload-all (peers.ts), which reloads
 *   every live pi session and then this one.
 * - /undo interrupts the turn, rewinds to before the last user message and
 *   puts that message back in the editor. /redo returns to where the last
 *   undo started, until a new prompt is sent.
 *
 * Built-in /model, /reload and /compact are dispatched before extension
 * commands, so the editor intercepts them rather than re-registering them.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	CustomEditor,
	type ExtensionAPI,
	type ExtensionCommandContext,
	type ExtensionContext,
	type KeybindingsManager,
	type Theme,
} from "@earendil-works/pi-coding-agent";
import {
	type Component,
	Editor,
	type EditorTheme,
	type Focusable,
	fuzzyFilter,
	Input,
	matchesKey,
	type KeyId,
	type TUI,
	truncateToWidth,
} from "@earendil-works/pi-tui";

type ChatModel = NonNullable<ExtensionContext["model"]>;

const FAVORITES_FILE = path.join(os.homedir(), ".pi", "agent", "model-favorites.json");
const LEADER_TIMEOUT_MS = 2000;
const MAX_VISIBLE_ROWS = 14;
const FALLBACK_COOLDOWN_MS = 30 * 60 * 1000;
const FALLBACK_ENTRY_TYPE = "budget-fallback";
const QUEUED_COMPACT_COMMAND = "opencode-compact-queued";

const modelKey = (model: { provider: string; id: string }) => `${model.provider}/${model.id}`;

type ModelRoles = { favorites: string[]; budget: string[] };
type ModelSection = "favorites" | "budget" | "provider";

function stringArray(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function loadRoles(): ModelRoles {
	try {
		const data = JSON.parse(fs.readFileSync(FAVORITES_FILE, "utf8"));
		if (Array.isArray(data)) return { favorites: stringArray(data), budget: [] };
		if (data && typeof data === "object") {
			const obj = data as { favorites?: unknown; budget?: unknown };
			return { favorites: stringArray(obj.favorites), budget: stringArray(obj.budget) };
		}
	} catch {}
	return { favorites: [], budget: [] };
}

function saveRoles(roles: ModelRoles): void {
	fs.writeFileSync(
		FAVORITES_FILE,
		`${JSON.stringify({ favorites: roles.favorites, budget: roles.budget }, null, 2)}\n`,
	);
}

function quotaFailureReason(errorMessage: string): string | undefined {
	const message = errorMessage ?? "";
	const status =
		/(?:\b(?:http|status(?:\s+code)?|error\s+code)\s*[:=]?\s*)(\d{3})\b/i.exec(message)?.[1] ??
		/^\s*\(?(\d{3})\b/.exec(message)?.[1] ??
		/\((\d{3})\)/.exec(message)?.[1];
	const statusCode = status ? Number(status) : undefined;
	if (statusCode === 409) return "status 409";
	if (statusCode === 402 || statusCode === 403) return `status ${statusCode}`;
	const keywords =
		/subscription|usage[\s_-]*limit|quota|billing|credits?|allowance|plan[\s_-]*limit|spend[\s_-]*limit/i;
	const match = keywords.exec(message);
	if (match) return match[0].toLowerCase().replace(/[_-]+/g, " ");
	return undefined;
}

function messageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((part): part is { type: "text"; text: string } => part?.type === "text" && typeof part.text === "string")
		.map((part) => part.text)
		.join("");
}

function findModel(models: ChatModel[], reference: string): ChatModel | undefined {
	const ref = reference.trim().toLowerCase();
	return (
		models.find((m) => modelKey(m).toLowerCase() === ref) ??
		models.find((m) => m.id.toLowerCase() === ref) ??
		models.find((m) => m.name?.toLowerCase() === ref)
	);
}

type Row = { kind: "header"; label: string } | { kind: "model"; model: ChatModel; section: ModelSection };

const rowId = (section: ModelSection, model: ChatModel) => `${section}:${modelKey(model)}`;

class ModelPicker implements Component, Focusable {
	private readonly input = new Input();
	private rows: Row[] = [];
	private selectedKey: string | undefined;
	private _focused = false;

	constructor(
		private readonly theme: Theme,
		private readonly keybindings: KeybindingsManager,
		private models: ChatModel[],
		private roles: ModelRoles,
		private readonly current: ChatModel | undefined,
		private readonly onToggleFavorite: (model: ChatModel) => ModelRoles,
		private readonly onToggleBudget: (model: ChatModel) => ModelRoles,
		private readonly done: (model: ChatModel | undefined) => void,
		private readonly requestRender: () => void,
		initialQuery = "",
	) {
		this.input.setValue(initialQuery);
		this.rebuild();
		const currentRow = this.modelRows().find(
			(r) => current !== undefined && modelKey(r.model) === modelKey(current),
		);
		if (currentRow && !initialQuery.trim()) this.selectedKey = rowId(currentRow.section, currentRow.model);
	}

	get focused(): boolean {
		return this._focused;
	}

	set focused(value: boolean) {
		this._focused = value;
		this.input.focused = value;
	}

	setModels(models: ChatModel[]): void {
		this.models = models;
		this.rebuild();
		this.requestRender();
	}

	private rebuild(): void {
		const query = this.input.getValue().trim();
		const matched = query
			? fuzzyFilter(this.models, query, (m) => `${m.id} ${m.name ?? ""} ${m.provider}`)
			: [...this.models].sort((a, b) => a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id));
		const byKey = new Map(matched.map((m) => [modelKey(m), m]));
		const favoriteSet = new Set(this.roles.favorites);
		const budgetSet = new Set(this.roles.budget);
		const orderedRoleModels = (keys: string[]): ChatModel[] => {
			const seen = new Set<string>();
			const result: ChatModel[] = [];
			for (const key of keys) {
				if (seen.has(key)) continue;
				seen.add(key);
				const model = byKey.get(key);
				if (model) result.push(model);
			}
			return result;
		};
		const favoriteModels = query
			? matched.filter((m) => favoriteSet.has(modelKey(m)))
			: orderedRoleModels(this.roles.favorites);
		const budgetModels = query
			? matched.filter((m) => budgetSet.has(modelKey(m)))
			: orderedRoleModels(this.roles.budget);
		const others = matched.filter((m) => {
			const key = modelKey(m);
			return !favoriteSet.has(key) && !budgetSet.has(key);
		});

		this.rows = [];
		if (favoriteModels.length > 0) {
			this.rows.push({ kind: "header", label: "Favorites" });
			for (const model of favoriteModels) this.rows.push({ kind: "model", model, section: "favorites" });
		}
		if (budgetModels.length > 0) {
			this.rows.push({ kind: "header", label: "Budget" });
			for (const model of budgetModels) this.rows.push({ kind: "model", model, section: "budget" });
		}
		let provider: string | undefined;
		for (const model of others) {
			if (model.provider !== provider) {
				provider = model.provider;
				this.rows.push({ kind: "header", label: provider });
			}
			this.rows.push({ kind: "model", model, section: "provider" });
		}

		const modelRows = this.modelRows();
		const keepSelection = !query && modelRows.some((r) => rowId(r.section, r.model) === this.selectedKey);
		if (!keepSelection) this.selectedKey = modelRows[0] ? rowId(modelRows[0].section, modelRows[0].model) : undefined;
	}

	private modelRows(): Array<Extract<Row, { kind: "model" }>> {
		return this.rows.filter((r): r is Extract<Row, { kind: "model" }> => r.kind === "model");
	}

	private selectedRow(): Extract<Row, { kind: "model" }> | undefined {
		return this.modelRows().find((r) => rowId(r.section, r.model) === this.selectedKey);
	}

	private selected(): ChatModel | undefined {
		return this.selectedRow()?.model;
	}

	private toggle(kind: "favorite" | "budget"): void {
		const row = this.selectedRow();
		if (!row) return;
		const model = row.model;
		const previousSection = row.section;
		this.roles = kind === "favorite" ? this.onToggleFavorite(model) : this.onToggleBudget(model);
		this.rebuild();
		const rows = this.modelRows();
		const target =
			rows.find((r) => r.section === previousSection && modelKey(r.model) === modelKey(model)) ??
			rows.find((r) => modelKey(r.model) === modelKey(model));
		if (target) this.selectedKey = rowId(target.section, target.model);
	}

	private move(delta: number): void {
		const rows = this.modelRows();
		if (rows.length === 0) return;
		const index = rows.findIndex((r) => rowId(r.section, r.model) === this.selectedKey);
		const next = (((index < 0 ? 0 : index + delta) % rows.length) + rows.length) % rows.length;
		this.selectedKey = rowId(rows[next].section, rows[next].model);
	}

	handleInput(data: string): void {
		const kb = this.keybindings;
		if (kb.matches(data, "tui.select.cancel")) {
			this.done(undefined);
		} else if (kb.matches(data, "tui.select.confirm")) {
			const model = this.selected();
			if (model) this.done(model);
		} else if (kb.matches(data, "tui.select.up")) {
			this.move(-1);
		} else if (kb.matches(data, "tui.select.down")) {
			this.move(1);
		} else if (kb.matches(data, "tui.select.pageUp")) {
			this.move(-(MAX_VISIBLE_ROWS - 2));
		} else if (kb.matches(data, "tui.select.pageDown")) {
			this.move(MAX_VISIBLE_ROWS - 2);
		} else if (matchesKey(data, "ctrl+f")) {
			this.toggle("favorite");
		} else if (matchesKey(data, "ctrl+b")) {
			this.toggle("budget");
		} else {
			const before = this.input.getValue();
			this.input.handleInput(data);
			if (this.input.getValue() !== before) this.rebuild();
		}
		this.requestRender();
	}

	render(width: number): string[] {
		const t = this.theme;
		const lines: string[] = [];
		const border = t.fg("border", "─".repeat(Math.max(0, width)));
		lines.push(border);
		lines.push(` ${t.bold("Select model")}`);
		lines.push(...this.input.render(width));
		lines.push("");

		const rowLines = this.rows.map((row) => {
			if (row.kind === "header") return { line: ` ${t.fg("muted", row.label)}`, selected: false };
			const key = modelKey(row.model);
			const selected = rowId(row.section, row.model) === this.selectedKey;
			const isCurrent = this.current !== undefined && key === modelKey(this.current);
			const cursor = selected ? t.fg("accent", "→ ") : "  ";
			const marker =
				row.section === "favorites"
					? t.fg("warning", "★ ")
					: row.section === "budget"
						? t.fg("accent", "$ ")
						: "  ";
			const check = isCurrent ? t.fg("success", " ✓") : "";
			const id = selected ? t.fg("accent", row.model.id) : row.model.id;
			const provider = row.section !== "provider" ? t.fg("dim", ` ${row.model.provider}`) : "";
			return { line: ` ${cursor}${marker}${id}${provider}${check}`, selected };
		});

		if (rowLines.length === 0) {
			lines.push(t.fg("muted", "   No matching models"));
		} else {
			const selectedIndex = Math.max(0, rowLines.findIndex((r) => r.selected));
			const start = Math.max(
				0,
				Math.min(selectedIndex - Math.floor(MAX_VISIBLE_ROWS / 2), rowLines.length - MAX_VISIBLE_ROWS),
			);
			for (const row of rowLines.slice(start, start + MAX_VISIBLE_ROWS)) lines.push(row.line);
			if (rowLines.length > MAX_VISIBLE_ROWS) {
				const index = this.modelRows().findIndex((r) => rowId(r.section, r.model) === this.selectedKey);
				lines.push(t.fg("dim", `   (${index + 1}/${this.modelRows().length})`));
			}
		}

		lines.push("");
		lines.push(t.fg("dim", " enter select · ctrl+f favorite · ctrl+b budget · esc cancel"));
		lines.push(border);
		return lines.map((line) => truncateToWidth(line, width));
	}

	invalidate(): void {
		this.input.invalidate?.();
	}
}

type AppAction = Parameters<CustomEditor["onAction"]>[0];

interface EditorHooks {
	openModelPicker(query?: string): void;
	cycleFavorite(direction: 1 | -1): boolean;
	setLeaderStatus(active: boolean): void;
	queueCompact(instructions: string): void;
}

const LEADER_COMMANDS: Partial<Record<KeyId, string>> = {
	u: "/undo",
	r: "/redo",
	n: "/new",
	l: "/resume",
	c: "/compact",
	g: "/tree",
	s: "/session",
	x: "/export",
	q: "/quit",
	b: "/sidebar",
};

const LEADER_ACTIONS: Partial<Record<KeyId, AppAction>> = {
	e: "app.editor.external",
	y: "app.message.copy",
	enter: "app.message.followUp",
	t: "app.thinking.cycle",
};

class OpencodeEditor extends CustomEditor {
	private hostSubmit: ((text: string) => void) | undefined;
	private leaderTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(
		tui: TUI,
		theme: EditorTheme,
		private readonly kb: KeybindingsManager,
		private readonly hooks: EditorHooks,
	) {
		super(tui, theme, kb);
		// The host assigns onSubmit after construction; wrap whatever it assigns.
		Object.defineProperty(this, "onSubmit", {
			configurable: true,
			enumerable: true,
			get: () => (this.hostSubmit ? (text: string) => this.routeSubmit(text) : undefined),
			set: (fn: ((text: string) => void) | undefined) => {
				this.hostSubmit = fn;
			},
		});
	}

	private routeSubmit(text: string): void {
		const trimmed = text.trim();
		if (trimmed === "/model" || trimmed.startsWith("/model ")) {
			this.hooks.openModelPicker(trimmed.slice("/model".length).trim() || undefined);
			return;
		}
		if (trimmed === "/reload" || trimmed.startsWith("/reload ")) {
			this.hostSubmit?.(`/reload-all${trimmed.slice("/reload".length)}`);
			return;
		}
		if (!this.routeCompact(trimmed)) this.hostSubmit?.(text);
	}

	private routeCompact(text: string): boolean {
		if (!/^\/compact(?:\s|$)/.test(text)) return false;
		this.hooks.queueCompact(text.slice("/compact".length).trim());
		return true;
	}

	private submitCompactFollowUp(): boolean {
		if (!this.routeCompact(this.getExpandedText().trim())) return false;
		this.setText("");
		return true;
	}

	private armLeader(): void {
		this.clearLeader();
		this.leaderTimer = setTimeout(() => this.clearLeader(), LEADER_TIMEOUT_MS);
		this.hooks.setLeaderStatus(true);
	}

	private clearLeader(): void {
		if (!this.leaderTimer) return;
		clearTimeout(this.leaderTimer);
		this.leaderTimer = undefined;
		this.hooks.setLeaderStatus(false);
	}

	private runLeader(data: string): boolean {
		for (const [key, command] of Object.entries(LEADER_COMMANDS) as Array<[KeyId, string]>) {
			if (matchesKey(data, key)) {
				if (!this.routeCompact(command)) this.hostSubmit?.(command);
				return true;
			}
		}
		for (const [key, action] of Object.entries(LEADER_ACTIONS) as Array<[KeyId, AppAction]>) {
			if (matchesKey(data, key)) {
				if (action !== "app.message.followUp" || !this.submitCompactFollowUp()) {
					this.actionHandlers.get(action)?.();
				}
				return true;
			}
		}
		if (matchesKey(data, "m")) {
			this.hooks.openModelPicker();
			return true;
		}
		return matchesKey(data, "escape") || matchesKey(data, "ctrl+x");
	}

	handleInput(data: string): void {
		if (this.leaderTimer) {
			this.clearLeader();
			if (this.runLeader(data)) return;
		}
		if (matchesKey(data, "ctrl+x")) {
			this.armLeader();
			return;
		}
		if (
			this.isShowingAutocomplete() &&
			(this.kb.matches(data, "tui.select.up") || this.kb.matches(data, "tui.select.down"))
		) {
			Editor.prototype.handleInput.call(this, data);
			return;
		}
		if (this.kb.matches(data, "app.model.select")) {
			this.hooks.openModelPicker();
			return;
		}
		if (this.kb.matches(data, "app.model.cycleForward") && this.hooks.cycleFavorite(1)) return;
		if (this.kb.matches(data, "app.model.cycleBackward") && this.hooks.cycleFavorite(-1)) return;
		const followUp = this.actionHandlers.get("app.message.followUp");
		if (followUp && this.kb.matches(data, "app.message.followUp")) {
			// Let CustomEditor resolve autocomplete before checking the command.
			this.actionHandlers.set("app.message.followUp", () => {
				if (!this.submitCompactFollowUp()) followUp();
			});
			try {
				super.handleInput(data);
			} finally {
				this.actionHandlers.set("app.message.followUp", followUp);
			}
			return;
		}
		super.handleInput(data);
	}
}

export default function (pi: ExtensionAPI) {
	let ctxRef: ExtensionContext | undefined;
	let pickerOpen = false;
	const redoStack: string[] = [];
	let lastUndoPrefill: string | undefined;
	let manualCompact: { started: boolean } | undefined;

	const cancelQueuedCompact = (ctx: ExtensionContext) => {
		if (!manualCompact || manualCompact.started) return;
		manualCompact = undefined;
		ctx.ui.notify("Queued compaction cancelled", "info");
	};

	type FallbackState = { primary: string; backup: string; until: number; reason: string };
	let fallbackState: FallbackState | undefined;
	let pendingContinuationId: string | undefined;
	const triedBudget = new Set<string>();
	let internalModelSwitch = false;
	let restoreTimer: ReturnType<typeof setTimeout> | undefined;
	let restorePending = false;

	const toggleFavorite = (model: ChatModel): ModelRoles => {
		const roles = loadRoles();
		const key = modelKey(model);
		const favorites = roles.favorites.includes(key)
			? roles.favorites.filter((k) => k !== key)
			: [...roles.favorites, key];
		const next = { favorites, budget: roles.budget };
		saveRoles(next);
		return next;
	};

	const toggleBudget = (model: ChatModel): ModelRoles => {
		const roles = loadRoles();
		const key = modelKey(model);
		const budget = roles.budget.includes(key)
			? roles.budget.filter((k) => k !== key)
			: [...roles.budget, key];
		const next = { favorites: roles.favorites, budget };
		saveRoles(next);
		return next;
	};

	const selectModel = async (ctx: ExtensionContext, model: ChatModel) => {
		if (await pi.setModel(model)) ctx.ui.notify(`Model: ${model.id}`, "info");
		else ctx.ui.notify(`No credentials for ${modelKey(model)}`, "error");
	};

	const setModelAuto = async (model: ChatModel): Promise<boolean> => {
		internalModelSwitch = true;
		try {
			return await pi.setModel(model);
		} finally {
			internalModelSwitch = false;
		}
	};

	const clearRestoreTimer = () => {
		if (!restoreTimer) return;
		clearTimeout(restoreTimer);
		restoreTimer = undefined;
	};

	const resolveModel = (ctx: ExtensionContext, key: string): ChatModel | undefined => {
		const available = ctx.modelRegistry.getAvailable() as ChatModel[];
		const found = available.find((m) => modelKey(m) === key);
		if (found) return found;
		const slash = key.indexOf("/");
		if (slash <= 0) return undefined;
		return ctx.modelRegistry.find(key.slice(0, slash), key.slice(slash + 1)) as ChatModel | undefined;
	};

	const attemptRestore = async () => {
		const state = fallbackState;
		const ctx = ctxRef;
		if (!state || !ctx || internalModelSwitch) return;
		if (!ctx.isIdle()) {
			restorePending = true;
			return;
		}
		restorePending = false;
		const primary = resolveModel(ctx, state.primary);
		if (!primary) {
			ctx.ui.notify(`Fallback recovery failed: ${state.primary} unavailable`, "error");
			return;
		}
		if (!(await setModelAuto(primary))) {
			ctx.ui.notify(`Fallback recovery failed: no credentials for ${state.primary}`, "error");
			return;
		}
		if (fallbackState === state) {
			fallbackState = undefined;
			clearRestoreTimer();
			pendingContinuationId = undefined;
			triedBudget.clear();
			pi.appendEntry(FALLBACK_ENTRY_TYPE, null);
		}
		ctx.ui.notify(`Restored model: ${state.primary}`, "info");
	};

	const scheduleRestore = (state: FallbackState) => {
		clearRestoreTimer();
		restorePending = false;
		const delay = Math.max(0, state.until - Date.now());
		restoreTimer = setTimeout(() => {
			restoreTimer = undefined;
			void attemptRestore();
		}, delay);
	};

	const cancelFallback = () => {
		pendingContinuationId = undefined;
		triedBudget.clear();
		restorePending = false;
		clearRestoreTimer();
		if (fallbackState) {
			fallbackState = undefined;
			pi.appendEntry(FALLBACK_ENTRY_TYPE, null);
		}
	};

	const openModelPicker = async (query?: string) => {
		const ctx = ctxRef;
		if (!ctx || pickerOpen) return;
		const roles = loadRoles();
		if (query) {
			const exact = findModel(ctx.modelRegistry.getAvailable() as ChatModel[], query);
			if (exact) {
				await selectModel(ctx, exact);
				return;
			}
		}

		pickerOpen = true;
		const refresh = new AbortController();
		try {
			const choice = await ctx.ui.custom<ChatModel | undefined>((tui, theme, keybindings, done) => {
				const picker = new ModelPicker(
					theme,
					keybindings,
					ctx.modelRegistry.getAvailable() as ChatModel[],
					roles,
					ctx.model,
					toggleFavorite,
					toggleBudget,
					done,
					() => tui.requestRender(),
					query,
				);
				ctx.modelRegistry
					.refresh({ signal: AbortSignal.any([refresh.signal, AbortSignal.timeout(15_000)]) })
					.then(() => {
						if (!refresh.signal.aborted) picker.setModels(ctx.modelRegistry.getAvailable() as ChatModel[]);
					})
					.catch(() => {});
				return picker;
			});
			if (choice) await selectModel(ctx, choice);
		} finally {
			refresh.abort();
			pickerOpen = false;
		}
	};

	const cycleFavorite = (direction: 1 | -1): boolean => {
		const ctx = ctxRef;
		if (!ctx) return false;
		const favorites = loadRoles().favorites;
		const models = ctx.modelRegistry.getAvailable() as ChatModel[];
		const cycle = favorites
			.map((key) => models.find((m) => modelKey(m) === key))
			.filter((m): m is ChatModel => m !== undefined);
		if (cycle.length === 0) return false;
		const index = ctx.model ? cycle.findIndex((m) => modelKey(m) === modelKey(ctx.model!)) : -1;
		const next = cycle[(index + direction + cycle.length) % cycle.length];
		void selectModel(ctx, next);
		return true;
	};

	pi.on("session_start", (_event, ctx) => {
		ctxRef = ctx;
		redoStack.length = 0;
		let restored: FallbackState | undefined;
		for (const entry of ctx.sessionManager.getEntries()) {
			if (entry.type !== "custom" || entry.customType !== FALLBACK_ENTRY_TYPE) continue;
			const data = (entry as { data?: unknown }).data;
			if (
				data &&
				typeof data === "object" &&
				typeof (data as FallbackState).primary === "string" &&
				typeof (data as FallbackState).backup === "string" &&
				typeof (data as FallbackState).until === "number" &&
				typeof (data as FallbackState).reason === "string"
			) {
				const state = data as FallbackState;
				restored = {
					primary: state.primary,
					backup: state.backup,
					until: state.until,
					reason: state.reason,
				};
			} else {
				restored = undefined;
			}
		}
		fallbackState = restored;
		pendingContinuationId = undefined;
		triedBudget.clear();
		restorePending = false;
		internalModelSwitch = false;
		if (fallbackState) scheduleRestore(fallbackState);
		else clearRestoreTimer();
		if (!ctx.hasUI) return;
		ctx.ui.setEditorComponent(
			(tui, theme, keybindings) =>
				new OpencodeEditor(tui, theme, keybindings, {
					openModelPicker: (query) => void openModelPicker(query),
					cycleFavorite,
					setLeaderStatus: (active) => ctx.ui.setStatus("opencode-leader", active ? "ctrl+x …" : undefined),
					queueCompact: (instructions) =>
						pi.sendUserMessage(`/${QUEUED_COMPACT_COMMAND} ${instructions}`, { expandPromptTemplates: true }),
				}),
		);
	});

	pi.on("before_agent_start", (event) => {
		if (event.messageType === "user") {
			triedBudget.clear();
			pendingContinuationId = undefined;
		}
	});

	pi.on("turn_end", async (event, ctx) => {
		ctxRef = ctx;
		const message = event.message as {
			role?: string;
			stopReason?: string;
			errorMessage?: string;
			provider?: string;
			model?: string;
		};
		if (message.role === "assistant" && (message.stopReason === "stop" || message.stopReason === "toolUse")) {
			triedBudget.clear();
			pendingContinuationId = undefined;
			return;
		}
		if (event.outcome !== "error" || message.role !== "assistant" || message.stopReason !== "error") return;
		const errorMessage = typeof message.errorMessage === "string" ? message.errorMessage : "";
		const reason = quotaFailureReason(errorMessage);
		if (!reason) {
			pendingContinuationId = undefined;
			return;
		}
		const currentKey = ctx.model ? modelKey(ctx.model) : undefined;
		const failingKey =
			message.provider && message.model ? `${message.provider}/${message.model}` : currentKey;
		const roles = loadRoles();
		const available = ctx.modelRegistry.getAvailable() as ChatModel[];
		const budgetModels = roles.budget
			.map((key) => available.find((m) => modelKey(m) === key))
			.filter((m): m is ChatModel => m !== undefined);
		let selected: ChatModel | undefined;
		for (const candidate of budgetModels) {
			const key = modelKey(candidate);
			if (key === currentKey || key === failingKey || triedBudget.has(key)) continue;
			triedBudget.add(key);
			if (await setModelAuto(candidate)) {
				selected = candidate;
				break;
			}
		}
		if (!selected) {
			pendingContinuationId = undefined;
			return;
		}
		const primary = fallbackState?.primary ?? failingKey ?? currentKey;
		if (primary) {
			const nextState: FallbackState = {
				primary,
				backup: modelKey(selected),
				until: Date.now() + FALLBACK_COOLDOWN_MS,
				reason,
			};
			fallbackState = nextState;
			pi.appendEntry(FALLBACK_ENTRY_TYPE, nextState);
			scheduleRestore(nextState);
		}
		pendingContinuationId = event.messageEntryId;
		ctx.ui.notify(`Fallback: ${modelKey(selected)} (limit hit)`, "info");
	});

	pi.on("agent_before_settle", async (event) => {
		const targetId = pendingContinuationId;
		if (!targetId) return;
		pendingContinuationId = undefined;
		return {
			entries: [
				...event.entries,
				{ type: "context_edit", targetId, replacement: null },
				{
					type: "custom_message",
					customType: "budget-fallback",
					content: "The previous request hit a subscription or quota limit. Continue the task from where it stopped.",
					display: false,
				},
			],
			continue: true,
		};
	});

	pi.on("agent_settled", (event, ctx) => {
		if (event.aborted) cancelQueuedCompact(ctx);
		ctxRef = ctx;
		if (restorePending || (fallbackState && fallbackState.until <= Date.now())) void attemptRestore();
	});

	pi.on("model_select", (_event, ctx) => {
		ctxRef = ctx;
		if (internalModelSwitch) return;
		cancelFallback();
	});

	pi.on("session_before_switch", (_event, ctx) => cancelQueuedCompact(ctx));
	pi.on("session_before_fork", (_event, ctx) => cancelQueuedCompact(ctx));

	pi.on("session_shutdown", () => {
		manualCompact = undefined;
		clearRestoreTimer();
		restorePending = false;
		pendingContinuationId = undefined;
		triedBudget.clear();
	});

	pi.on("agent_start", () => {
		redoStack.length = 0;
	});

	pi.registerCommand(QUEUED_COMPACT_COMMAND, {
		description: "Compact after the current work finishes",
		handler: async (args, ctx) => {
			if (manualCompact) {
				ctx.ui.notify("Manual compaction is already queued or running", "info");
				return;
			}
			const request = { started: false };
			manualCompact = request;
			try {
				if (!ctx.isIdle()) ctx.ui.notify("Compaction queued until current work finishes", "info");
				do {
					await ctx.waitForIdle();
					if (manualCompact !== request) return;
				} while (!ctx.isIdle());
				request.started = true;
				await new Promise<void>((resolve) => {
					ctx.compact({
						customInstructions: args.trim() || undefined,
						// The TUI already reports the result of manual compaction.
						onComplete: () => resolve(),
						onError: () => resolve(),
					});
				});
			} finally {
				if (manualCompact === request) manualCompact = undefined;
			}
		},
	});

	pi.registerCommand("undo", {
		description: "Interrupt and rewind to before the last message, restoring it to the editor",
		handler: async (_args, ctx: ExtensionCommandContext) => {
			if (!ctx.isIdle()) {
				ctx.abort();
				await ctx.waitForIdle();
			}
			const target = [...ctx.sessionManager.getBranch()]
				.reverse()
				.find((entry) => entry.type === "message" && entry.message.role === "user");
			if (!target || target.type !== "message") {
				ctx.ui.notify("Nothing to undo", "info");
				return;
			}
			const leafId = ctx.sessionManager.getLeafId();
			const editorText = ctx.ui.getEditorText().trim();
			const draft = editorText === lastUndoPrefill?.trim() ? "" : editorText;
			const text = messageText((target.message as { content?: unknown }).content);
			const result = await ctx.navigateTree(target.id, { summarize: false });
			if (result.cancelled) return;
			if (leafId) redoStack.push(leafId);
			lastUndoPrefill = draft && draft !== text ? `${text}\n\n${draft}` : text;
			ctx.ui.setEditorText(lastUndoPrefill);
		},
	});

	pi.registerCommand("redo", {
		description: "Return to where the last /undo started",
		handler: async (_args, ctx: ExtensionCommandContext) => {
			const leafId = redoStack.pop();
			if (!leafId) {
				ctx.ui.notify("Nothing to redo", "info");
				return;
			}
			await ctx.waitForIdle();
			const editorText = ctx.ui.getEditorText();
			const result = await ctx.navigateTree(leafId, { summarize: false });
			if (result.cancelled) {
				redoStack.push(leafId);
				return;
			}
			if (editorText.trim() === lastUndoPrefill?.trim()) ctx.ui.setEditorText("");
		},
	});
}
