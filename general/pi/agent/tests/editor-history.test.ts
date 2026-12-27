import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

class FakeEditor {
	history: string[] = [];
	historyIndex = -1;
	historyDraft = "";
	delegated = 0;
	text = "";
	keybindings = {
		matches: (_data: string, action: string) => action === "app.clear",
	};

	constructor(..._args: unknown[]) {}

	getText(): string {
		return this.text;
	}

	setText(text: string): void {
		this.text = text;
	}

	addToHistory(text: string): void {
		const trimmed = text.trim();
		if (!trimmed) return;
		this.history = this.history.filter((entry) => entry !== trimmed);
		this.history.unshift(trimmed);
		if (this.history.length > 100) this.history.length = 100;
	}

	handleInput(_data: string): void {
		this.delegated++;
	}
}

mock.module("@earendil-works/pi-coding-agent", () => ({ CustomEditor: FakeEditor }));

const mod = await import("../extensions/editor-history.ts");

let dir: string;

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), "editor-history-"));
});

afterEach(() => {
	fs.rmSync(dir, { recursive: true, force: true });
});

test("historyFilePath joins dir, subdir and session id", () => {
	expect(mod.historyFilePath("abc", "/tmp/base")).toBe(path.join("/tmp/base", "editor-history", "abc.json"));
});

test("mergeHistory puts stored before transcript and reverses the transcript", () => {
	const merged = mod.mergeHistory(["stored"], ["old", "new"]);
	expect(merged).toEqual(["stored", "new", "old"]);
});

test("mergeHistory dedupes on trimmed text", () => {
	const merged = mod.mergeHistory(["hello "], ["hello", "other"]);
	expect(merged).toEqual(["hello", "other"]);
});

test("mergeHistory caps at 100", () => {
	const stored = Array.from({ length: 60 }, (_, i) => `s${i}`);
	const transcript = Array.from({ length: 60 }, (_, i) => `t${i}`);
	expect(mod.mergeHistory(stored, transcript).length).toBe(100);
});

test("userPromptTexts extracts strings and text parts, skipping others and empties", () => {
	const entries = [
		{ type: "message", message: { role: "user", content: "  hello  " } },
		{ type: "message", message: { role: "assistant", content: "ignore me" } },
		{
			type: "message",
			message: {
				role: "user",
				content: [
					{ type: "text", text: "a" },
					{ type: "text", text: "b" },
				],
			},
		},
		{ type: "message", message: { role: "user", content: "   " } },
		{ type: "message", message: { role: "user", content: [{ type: "text", text: "  " }] } },
		{ type: "other" },
	];
	expect(mod.userPromptTexts(entries)).toEqual(["hello", "a\nb"]);
});

test("readHistory on a missing file returns []", () => {
	expect(mod.readHistory(path.join(dir, "missing.json"))).toEqual([]);
});

test("writeHistory then readHistory round-trips", () => {
	const file = path.join(dir, "round-trip.json");
	mod.writeHistory(file, ["second", "first"]);
	expect(mod.readHistory(file)).toEqual(["second", "first"]);
});

test("readHistory on a non-array returns []", () => {
	const file = path.join(dir, "object.json");
	fs.writeFileSync(file, JSON.stringify({ not: "an array" }));
	expect(mod.readHistory(file)).toEqual([]);
});

test("readHistory caps at 100", () => {
	const file = path.join(dir, "cap.json");
	fs.writeFileSync(file, JSON.stringify(Array.from({ length: 150 }, (_, i) => String(i))));
	expect(mod.readHistory(file).length).toBe(100);
});

test("constructing with a seed populates history", () => {
	const editor = new mod.HistoryEditor({}, {}, {}, ["one", "two"], path.join(dir, "seed.json")) as any;
	expect(editor.history).toEqual(["one", "two"]);
	expect(editor.historyIndex).toBe(-1);
});

test("clear key with a non-empty editor adds the draft and delegates", () => {
	const file = path.join(dir, "clear.json");
	const editor = new mod.HistoryEditor({}, {}, {}, [], file) as any;
	editor.setText("draft prompt");
	editor.handleInput("\x03");
	expect(editor.history).toEqual(["draft prompt"]);
	expect(editor.delegated).toBe(1);
	expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(["draft prompt"]);
});

test("clear key with an empty editor just delegates", () => {
	const file = path.join(dir, "empty.json");
	const editor = new mod.HistoryEditor({}, {}, {}, [], file) as any;
	editor.setText("   ");
	editor.handleInput("\x03");
	expect(editor.history).toEqual([]);
	expect(editor.delegated).toBe(1);
});

test("addToHistory writes the file", () => {
	const file = path.join(dir, "submit.json");
	const editor = new mod.HistoryEditor({}, {}, {}, [], file) as any;
	editor.addToHistory("from submit");
	expect(editor.history).toEqual(["from submit"]);
	expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(["from submit"]);
});
