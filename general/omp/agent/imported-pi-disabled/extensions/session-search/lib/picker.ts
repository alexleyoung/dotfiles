import fs from "node:fs";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import { relativeAge, shortDir, truncate } from "./format.js";

export interface PickerOptions {
	query: string;
	note?: string;
	canResumeInTab: boolean;
}

const MAX_ROWS = 10;

function renderLines(
	response: { results: any[] },
	options: PickerOptions,
	home: string,
	selected: number,
	theme: Theme,
	width: number,
): string[] {
	const results = response.results.slice(0, MAX_ROWS);
	const now = Date.now();
	const lines: string[] = [""];
	const title = theme.fg("accent", " Session search ");
	lines.push(theme.fg("borderMuted", "───") + title + theme.fg("borderMuted", "─".repeat(Math.max(0, width - 21))));
	const count = `${results.length} result${results.length === 1 ? "" : "s"}`;
	lines.push(`  ${theme.fg("muted", truncate(options.query, 80))} ${theme.fg("dim", `· ${count}`)}`);
	if (options.note) lines.push(`  ${theme.fg("dim", options.note)}`);
	lines.push("");

	results.forEach((r, i) => {
		const isSelected = i === selected;
		const marker = isSelected ? theme.fg("accent", "▸") : " ";
		const n = theme.fg("dim", `${i + 1}.`.padStart(3));
		const name = truncate(r.title || "(untitled)", 120);
		const text = isSelected ? theme.fg("accent", theme.bold(name)) : theme.fg("text", name);
		lines.push(` ${marker}${n} ${text}`);

		const missing = r.directory && !fs.existsSync(r.directory) ? " (missing dir)" : "";
		const meta = `${relativeAge(r.updated, now)} · ${shortDir(r.directory, home)}${missing}`;
		lines.push(`      ${theme.fg(missing ? "warning" : "dim", meta)}`);

		const why = truncate(String(r.why || r.summary || "").replace(/\s+/g, " ").trim(), 200);
		if (why) lines.push(`      ${theme.fg("muted", why)}`);
		lines.push("");
	});

	const keys = results.length > 1 ? `1-${results.length % 10}` : "1";
	const action = options.canResumeInTab ? "to resume here" : "to copy the resume command";
	const enter = options.canResumeInTab ? "Enter resume" : "Enter copy command";
	lines.push(`  ${theme.fg("dim", `Press ${keys} ${action} · ↑↓ move, ${enter}, Esc cancel`)}`);
	lines.push("");
	return lines.map((l) => truncateToWidth(l, width));
}

export async function pickSession(
	ctx: any,
	response: { results: any[] },
	home: string,
	options: PickerOptions,
): Promise<number | null> {
	const count = Math.min(response.results.length, MAX_ROWS);
	return ctx.ui.custom<number | null>((tui: any, theme: Theme, keybindings: any, done: (r: number | null) => void) => {
		let selected = 0;
		let cachedWidth: number | undefined;
		let cachedLines: string[] | undefined;
		const invalidate = () => {
			cachedWidth = undefined;
			cachedLines = undefined;
		};
		const move = (delta: number) => {
			selected = (selected + delta + count) % count;
			invalidate();
			tui.requestRender();
		};
		return {
			render(width: number) {
				if (cachedLines && cachedWidth === width) return cachedLines;
				cachedWidth = width;
				cachedLines = renderLines(response, options, home, selected, theme, width);
				return cachedLines;
			},
			handleInput(data: string) {
				if (/^[0-9]$/.test(data)) {
					const index = data === "0" ? 9 : Number(data) - 1;
					if (index < count) done(index);
					return;
				}
				if (keybindings.matches(data, "tui.select.up")) return move(-1);
				if (keybindings.matches(data, "tui.select.down")) return move(1);
				if (keybindings.matches(data, "tui.select.confirm")) return done(selected);
				if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c") || matchesKey(data, "q")) done(null);
			},
			invalidate,
		};
	});
}
