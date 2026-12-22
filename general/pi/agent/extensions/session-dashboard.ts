/**
 * `/sessions` -- list dormant and recent sessions, then resume or delete one.
 *
 * Pi's built-in `/resume` picker covers the common case. This adds the columns
 * that matter when sessions have piled up and you are deciding what to throw
 * away: how stale each one is, how big its context grew, and which directory it
 * belongs to.
 *
 * Context size is read from the last assistant message's `totalTokens`, which
 * is the cheapest honest proxy for "how heavy is this session". Reading it
 * means opening the file, so only the rows actually shown are measured, and
 * oversized files are skipped rather than stalling the picker.
 *
 * Cost is shown only when the provider reports it; not every provider does,
 * so the column stays hidden rather than displaying a confident $0.00.
 */

import { readFile, stat, unlink } from "node:fs/promises";
import * as os from "node:os";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { SessionManager } from "@earendil-works/pi-coding-agent";

/** Rows shown before the list is truncated. `/sessions all` lifts this. */
const DEFAULT_LIMIT = 25;

/** Past this, the token scan is skipped: a dashboard must not hang on one huge transcript. */
const MAX_SCAN_BYTES = 8 * 1024 * 1024;

const SUMMARY_WIDTH = 42;

interface Measured {
	contextTokens?: number;
	cost: number;
}

function shortenPath(p: string): string {
	const home = os.homedir();
	return p.startsWith(home) ? `~${p.slice(home.length)}` : p;
}

function relativeAge(then: Date): string {
	const seconds = Math.max(0, Math.round((Date.now() - then.getTime()) / 1000));
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours}h`;
	const days = Math.round(hours / 24);
	return days < 365 ? `${days}d` : `${Math.round(days / 365)}y`;
}

function formatTokens(count: number | undefined): string {
	if (count === undefined) return "—";
	if (count < 1000) return String(count);
	if (count < 1_000_000) return `${Math.round(count / 1000)}k`;
	return `${(count / 1_000_000).toFixed(1)}M`;
}

function pad(text: string, width: number): string {
	const clipped = text.length > width ? `${text.slice(0, width - 1)}…` : text;
	return clipped.padEnd(width);
}

/**
 * Read a session's final context size and accumulated cost.
 *
 * Only the last assistant message carries the current context size, but cost
 * accumulates across the whole file, so both are gathered in one pass. A file
 * that cannot be read or parsed yields no measurement instead of failing the
 * command -- a corrupt transcript is exactly one of the things the user may be
 * opening this dashboard to clean up.
 */
async function measure(path: string): Promise<Measured> {
	try {
		const { size } = await stat(path);
		if (size > MAX_SCAN_BYTES) return { cost: 0 };

		const contents = await readFile(path, "utf-8");
		let contextTokens: number | undefined;
		let cost = 0;

		for (const line of contents.split("\n")) {
			if (!line.startsWith("{")) continue;
			let entry: any;
			try {
				entry = JSON.parse(line);
			} catch {
				continue;
			}
			const usage = entry?.message?.usage;
			if (!usage) continue;
			if (typeof usage.totalTokens === "number") contextTokens = usage.totalTokens;
			if (typeof usage.cost?.total === "number") cost += usage.cost.total;
		}
		return { contextTokens, cost };
	} catch {
		return { cost: 0 };
	}
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("sessions", {
		description: "List sessions with age, size and directory; resume or delete one (usage: /sessions [all])",
		handler: async (args, ctx: any) => {
			const showAll = args.trim().toLowerCase() === "all";

			let sessions = await SessionManager.listAll();
			if (sessions.length === 0) {
				ctx.ui.notify("No sessions found.", "info");
				return;
			}

			sessions.sort((a, b) => b.modified.getTime() - a.modified.getTime());
			const total = sessions.length;
			if (!showAll) sessions = sessions.slice(0, DEFAULT_LIMIT);

			const measured = await Promise.all(sessions.map((s) => measure(s.path)));
			const anyCost = measured.some((m) => m.cost > 0);

			const currentFile = ctx.sessionManager?.getSessionFile?.();
			const rows = sessions.map((s, i) => {
				const summary = s.name || s.firstMessage || "(empty)";
				const here = s.path === currentFile ? "*" : " ";
				const cost = anyCost ? ` ${`$${measured[i].cost.toFixed(2)}`.padStart(7)}` : "";
				return (
					`${here}${pad(summary.replace(/\s+/g, " "), SUMMARY_WIDTH)} ` +
					`${relativeAge(s.modified).padStart(4)} ` +
					`${String(s.messageCount).padStart(4)}msg ` +
					`${formatTokens(measured[i].contextTokens).padStart(5)}${cost}  ` +
					shortenPath(s.cwd || "?")
				);
			});

			const shown = showAll ? `${total}` : `${sessions.length} of ${total}`;
			const choice = await ctx.ui.select(
				`Sessions (${shown}, newest first; * is the current one)` +
					(showAll ? "" : " — /sessions all for the rest"),
				[...rows, "Cancel"],
			);
			if (!choice || choice === "Cancel") return;

			const index = rows.indexOf(choice);
			if (index < 0) return;
			const picked = sessions[index];

			const action = await ctx.ui.select(`${picked.name || picked.firstMessage || picked.id}`, [
				"Resume",
				"Delete",
				"Cancel",
			]);

			if (action === "Resume") {
				if (picked.path === currentFile) {
					ctx.ui.notify("That is the current session.", "info");
					return;
				}
				const result = await ctx.switchSession(picked.path);
				if (result?.cancelled) ctx.ui.notify("Switch cancelled.", "warn");
				return;
			}

			if (action === "Delete") {
				if (picked.path === currentFile) {
					ctx.ui.notify("Refusing to delete the session you are in.", "error");
					return;
				}
				// Deleting a transcript is unrecoverable, so name what is going
				// rather than relying on the row the user clicked a moment ago.
				const confirmed = await ctx.ui.select(
					`Delete "${picked.name || picked.firstMessage || picked.id}" (${picked.messageCount} messages, ${shortenPath(picked.cwd || "?")})?\n\nThis cannot be undone.`,
					["Delete", "Cancel"],
				);
				if (confirmed !== "Delete") return;
				try {
					await unlink(picked.path);
					ctx.ui.notify("Session deleted.", "info");
				} catch (error: any) {
					ctx.ui.notify(`Could not delete: ${error?.message ?? error}`, "error");
				}
			}
		},
	});
}
