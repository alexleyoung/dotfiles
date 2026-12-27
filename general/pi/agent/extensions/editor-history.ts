/**
 * Keep prompt history across editor rebuilds.
 *
 * Core holds prompt history in memory only and rebuilds the editor on /reload,
 * so anything sent before a reload vanishes from the up/down list. Ctrl+C also
 * clears the editor without recording the draft. This replaces the editor
 * component with one that seeds history from disk plus the session transcript
 * and writes it back whenever it changes.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

const MAX_HISTORY = 100;

function defaultAgentDir(): string {
	return process.env.PI_CODING_AGENT_DIR ?? path.join(os.homedir(), ".pi", "agent");
}

export function historyFilePath(sessionId: string, dir: string = defaultAgentDir()): string {
	return path.join(dir, "editor-history", `${sessionId}.json`);
}

export function readHistory(file: string): string[] {
	try {
		const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((entry): entry is string => typeof entry === "string").slice(0, MAX_HISTORY);
	} catch {
		return [];
	}
}

export function writeHistory(file: string, entries: string[]): void {
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, JSON.stringify(entries.slice(0, MAX_HISTORY)));
	} catch {
		// A persistence failure must never break input.
	}
}

export function userPromptTexts(entries: unknown[]): string[] {
	const texts: string[] = [];
	for (const entry of entries) {
		const e = entry as { type?: string; message?: { role?: string; content?: unknown } };
		if (e.type !== "message" || e.message?.role !== "user") continue;
		const content = e.message.content;
		let raw: string | undefined;
		if (typeof content === "string") {
			raw = content;
		} else if (Array.isArray(content)) {
			raw = content
				.filter(
					(part): part is { type: string; text: string } =>
						typeof part === "object" &&
						part !== null &&
						(part as { type?: unknown }).type === "text" &&
						typeof (part as { text?: unknown }).text === "string",
				)
				.map((part) => part.text)
				.join("\n");
		}
		const trimmed = raw?.trim();
		if (trimmed) texts.push(trimmed);
	}
	return texts;
}

export function mergeHistory(stored: string[], transcript: string[]): string[] {
	const merged: string[] = [];
	const seen = new Set<string>();
	const add = (text: string) => {
		const trimmed = text.trim();
		if (!trimmed || seen.has(trimmed)) return;
		seen.add(trimmed);
		merged.push(trimmed);
	};
	for (const text of stored) add(text);
	for (let i = transcript.length - 1; i >= 0; i--) add(transcript[i]);
	return merged.slice(0, MAX_HISTORY);
}

interface HistoryEditorLike {
	history?: string[];
	historyIndex?: number;
	getText(): string;
	addToHistory(t: string): void;
	handleInput(d: string): void;
	keybindings?: { matches(data: string, action: string): boolean };
}

/**
 * Decorate an existing editor instance with prompt history instead of
 * replacing it, so editors installed by other extensions keep working.
 * Returns the same instance. Pi's editor component slot holds a single
 * factory with no chaining, so whoever calls setEditorComponent last wins.
 */
export function withHistory<T extends HistoryEditorLike>(base: T, seed: string[], file: string): T {
	const editor = base as any;
	editor.history = [...seed];
	editor.historyIndex = -1;

	const originalAddToHistory = base.addToHistory.bind(base);
	editor.addToHistory = (text: string) => {
		originalAddToHistory(text);
		writeHistory(file, editor.history ?? []);
	};

	const originalHandleInput = base.handleInput.bind(base);
	editor.handleInput = (data: string) => {
		if (base.keybindings?.matches(data, "app.clear") && base.getText().trim() !== "") {
			base.addToHistory(base.getText());
		}
		originalHandleInput(data);
	};

	return base;
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		const file = historyFilePath(ctx.sessionManager.getSessionId());
		const seed = mergeHistory(readHistory(file), userPromptTexts(ctx.sessionManager.buildContextEntries()));
		writeHistory(file, seed);
		const install = () => {
			// setEditorComponent is last-writer-wins with no chaining, so defer until
			// every extension's session_start has run and then wrap the final factory.
			const previous = ctx.ui.getEditorComponent();
			ctx.ui.setEditorComponent((tui, theme, keybindings) =>
				withHistory(
					previous ? previous(tui, theme, keybindings) : new CustomEditor(tui, theme, keybindings),
					seed,
					file,
				),
			);
		};
		setTimeout(install, 0);
	});
}
