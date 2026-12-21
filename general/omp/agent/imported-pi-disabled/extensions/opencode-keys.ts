/**
 * OpenCode-style keys and model picker.
 *
 * - /model, ctrl+l and ctrl+x m open a picker with a Favorites section above
 *   every model from the listed providers. ctrl+f toggles a favorite; favorites live in
 *   ~/.pi/agent/model-favorites.json.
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
 * Built-in /model and /reload are dispatched before extension commands, so
 * they are intercepted at the editor's submit callback rather than
 * re-registered.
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
const LISTED_PROVIDERS = /^anthropic/;
const LEADER_TIMEOUT_MS = 2000;
const MAX_VISIBLE_ROWS = 14;

const modelKey = (model: { provider: string; id: string }) => `${model.provider}/${model.id}`;

function loadFavorites(): string[] {
	try {
		const data = JSON.parse(fs.readFileSync(FAVORITES_FILE, "utf8"));
		return Array.isArray(data) ? data.filter((v): v is string => typeof v === "string") : [];
	} catch {
		return [];
	}
}

function saveFavorites(favorites: string[]): void {
	fs.writeFileSync(FAVORITES_FILE, `${JSON.stringify(favorites, null, 2)}\n`);
}

function messageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((part): part is { type: "text"; text: string } => part?.type === "text" && typeof part.text === "string")
		.map((part) => part.text)
		.join("");
}

function listedModels(ctx: ExtensionContext, favorites: string[]): ChatModel[] {
	const available = ctx.modelRegistry.getAvailable() as ChatModel[];
	const favoriteSet = new Set(favorites);
	return available.filter((m) => LISTED_PROVIDERS.test(m.provider) || favoriteSet.has(modelKey(m)));
}

function findModel(models: ChatModel[], reference: string): ChatModel | undefined {
	const ref = reference.trim().toLowerCase();
	return (
		models.find((m) => modelKey(m).toLowerCase() === ref) ??
		models.find((m) => m.id.toLowerCase() === ref) ??
		models.find((m) => m.name?.toLowerCase() === ref)
	);
}

type Row = { kind: "header"; label: string } | { kind: "model"; model: ChatModel; favorite: boolean };

class ModelPicker implements Component, Focusable {
	private readonly input = new Input();
	private rows: Row[] = [];
	private selectedKey: string | undefined;
	private _focused = false;

	constructor(
		private readonly theme: Theme,
		private readonly keybindings: KeybindingsManager,
		private models: ChatModel[],
		private favorites: string[],
		private readonly current: ChatModel | undefined,
		private readonly onToggleFavorite: (model: ChatModel) => string[],
		private readonly done: (model: ChatModel | undefined) => void,
		private readonly requestRender: () => void,
		initialQuery = "",
	) {
		this.input.setValue(initialQuery);
		this.selectedKey = current ? modelKey(current) : undefined;
		this.rebuild();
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
		const favoriteSet = new Set(this.favorites);
		const favoriteModels = query
			? matched.filter((m) => favoriteSet.has(modelKey(m)))
			: this.favorites.map((key) => byKey.get(key)).filter((m): m is ChatModel => m !== undefined);
		const others = matched.filter((m) => !favoriteSet.has(modelKey(m)));

		this.rows = [];
		if (favoriteModels.length > 0) {
			this.rows.push({ kind: "header", label: "Favorites" });
			for (const model of favoriteModels) this.rows.push({ kind: "model", model, favorite: true });
		}
		let provider: string | undefined;
		for (const model of others) {
			if (model.provider !== provider) {
				provider = model.provider;
				this.rows.push({ kind: "header", label: provider });
			}
			this.rows.push({ kind: "model", model, favorite: false });
		}

		const modelRows = this.modelRows();
		const keepSelection = !query && modelRows.some((r) => modelKey(r.model) === this.selectedKey);
		if (!keepSelection) this.selectedKey = modelRows[0] ? modelKey(modelRows[0].model) : undefined;
	}

	private modelRows(): Array<Extract<Row, { kind: "model" }>> {
		return this.rows.filter((r): r is Extract<Row, { kind: "model" }> => r.kind === "model");
	}

	private selected(): ChatModel | undefined {
		return this.modelRows().find((r) => modelKey(r.model) === this.selectedKey)?.model;
	}

	private move(delta: number): void {
		const rows = this.modelRows();
		if (rows.length === 0) return;
		const index = rows.findIndex((r) => modelKey(r.model) === this.selectedKey);
		const next = (((index < 0 ? 0 : index + delta) % rows.length) + rows.length) % rows.length;
		this.selectedKey = modelKey(rows[next].model);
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
			const model = this.selected();
			if (model) {
				this.favorites = this.onToggleFavorite(model);
				this.rebuild();
				this.selectedKey = modelKey(model);
			}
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
			const selected = key === this.selectedKey;
			const isCurrent = this.current !== undefined && key === modelKey(this.current);
			const cursor = selected ? t.fg("accent", "→ ") : "  ";
			const star = row.favorite ? t.fg("warning", "★ ") : "  ";
			const check = isCurrent ? t.fg("success", " ✓") : "";
			const id = selected ? t.fg("accent", row.model.id) : row.model.id;
			const provider = row.favorite ? t.fg("dim", ` ${row.model.provider}`) : "";
			return { line: ` ${cursor}${star}${id}${provider}${check}`, selected };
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
				const index = this.modelRows().findIndex((r) => modelKey(r.model) === this.selectedKey);
				lines.push(t.fg("dim", `   (${index + 1}/${this.modelRows().length})`));
			}
		}

		lines.push("");
		lines.push(t.fg("dim", " enter select · ctrl+f favorite · ctrl+n/ctrl+p move · esc cancel"));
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
		this.hostSubmit?.(text);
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
				this.hostSubmit?.(command);
				return true;
			}
		}
		for (const [key, action] of Object.entries(LEADER_ACTIONS) as Array<[KeyId, AppAction]>) {
			if (matchesKey(data, key)) {
				this.actionHandlers.get(action)?.();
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
		super.handleInput(data);
	}
}

export default function (pi: ExtensionAPI) {
	let ctxRef: ExtensionContext | undefined;
	let pickerOpen = false;
	const redoStack: string[] = [];
	let lastUndoPrefill: string | undefined;

	const toggleFavorite = (model: ChatModel): string[] => {
		const key = modelKey(model);
		const favorites = loadFavorites();
		const next = favorites.includes(key) ? favorites.filter((k) => k !== key) : [...favorites, key];
		saveFavorites(next);
		return next;
	};

	const selectModel = async (ctx: ExtensionContext, model: ChatModel) => {
		if (await pi.setModel(model)) ctx.ui.notify(`Model: ${model.id}`, "info");
		else ctx.ui.notify(`No credentials for ${modelKey(model)}`, "error");
	};

	const openModelPicker = async (query?: string) => {
		const ctx = ctxRef;
		if (!ctx || pickerOpen) return;
		const favorites = loadFavorites();
		if (query) {
			const exact = findModel(listedModels(ctx, favorites), query);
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
					listedModels(ctx, favorites),
					favorites,
					ctx.model,
					toggleFavorite,
					done,
					() => tui.requestRender(),
					query,
				);
				ctx.modelRegistry
					.refresh({ signal: AbortSignal.any([refresh.signal, AbortSignal.timeout(15_000)]) })
					.then(() => {
						if (!refresh.signal.aborted) picker.setModels(listedModels(ctx, loadFavorites()));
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
		const favorites = loadFavorites();
		const models = listedModels(ctx, favorites);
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
		if (!ctx.hasUI) return;
		ctx.ui.setEditorComponent(
			(tui, theme, keybindings) =>
				new OpencodeEditor(tui, theme, keybindings, {
					openModelPicker: (query) => void openModelPicker(query),
					cycleFavorite,
					setLeaderStatus: (active) => ctx.ui.setStatus("opencode-leader", active ? "ctrl+x …" : undefined),
				}),
		);
	});

	pi.on("agent_start", () => {
		redoStack.length = 0;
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
