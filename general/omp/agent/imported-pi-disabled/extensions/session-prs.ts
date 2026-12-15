/**
 * Tracks the pull requests related to a session, grouped by Jira ticket.
 *
 * The agent records PRs with the `session_prs` tool; the user views them with
 * `/prs` and can edit with `/prs add <url> [KEY...]` and `/prs rm <url|n>`.
 *
 * State is snapshotted into tool result details (agent edits) and custom
 * entries (user edits), and rebuilt from the active branch, so /tree and forks
 * see the list as it was at that point in history.
 */

import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { hyperlink, matchesKey, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";

const TOOL_NAME = "session_prs";
const ENTRY_TYPE = "session-prs";
const GITHUB_HOST = "github.com";
const JIRA_BROWSE = "https://jira.example.com/browse/";
const TICKET_RE = /\b[A-Z][A-Z0-9]+-\d+\b/g;
const NO_TICKET = "";

type PrState = "open" | "draft" | "merged" | "closed";

interface SessionPr {
	url: string;
	owner: string;
	repo: string;
	number: number;
	title?: string;
	state?: PrState;
	tickets: string[];
}

interface PrsSnapshot {
	prs: SessionPr[];
	ticketSummaries: Record<string, string>;
}

interface ToolDetails extends PrsSnapshot {
	action: string;
	error?: string;
}

const Params = Type.Object({
	action: StringEnum(["add", "update", "remove", "list"] as const),
	url: Type.Optional(
		Type.String({ description: "PR URL, or owner/repo#123 (required for add/update/remove)" }),
	),
	tickets: Type.Optional(
		Type.Array(Type.String(), {
			description: "Jira keys the PR belongs to, e.g. ['PROJ-12345']. Inferred from the title if omitted.",
		}),
	),
	title: Type.Optional(Type.String({ description: "PR title" })),
	state: Type.Optional(StringEnum(["open", "draft", "merged", "closed"] as const)),
	ticket_summaries: Type.Optional(
		Type.Record(Type.String(), Type.String(), {
			description: "Short Jira summaries keyed by ticket, e.g. {'PROJ-12345': 'Add retry to export job'}",
		}),
	),
});

function parsePrRef(ref: string): Pick<SessionPr, "url" | "owner" | "repo" | "number"> | undefined {
	const s = ref.trim();
	const full = s.match(/^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
	if (full) {
		const [, host, owner, repo, num] = full;
		return { url: `https://${host}/${owner}/${repo}/pull/${num}`, owner, repo, number: Number(num) };
	}
	const short = s.match(/^([\w.-]+)\/([\w.-]+)(?:#|\/pull\/)(\d+)$/);
	if (short) {
		const [, owner, repo, num] = short;
		return { url: `https://${GITHUB_HOST}/${owner}/${repo}/pull/${num}`, owner, repo, number: Number(num) };
	}
	return undefined;
}

function extractTickets(text: string | undefined): string[] {
	return [...new Set(text?.match(TICKET_RE) ?? [])];
}

function normalizeTickets(tickets: string[]): string[] {
	return [...new Set(tickets.map((t) => t.trim().toUpperCase()).filter((t) => /^[A-Z][A-Z0-9]+-\d+$/.test(t)))];
}

function prLabel(pr: SessionPr): string {
	return `${pr.repo}/pull/${pr.number}`;
}

function groupByTicket(prs: SessionPr[]): Map<string, SessionPr[]> {
	const groups = new Map<string, SessionPr[]>();
	for (const pr of prs) {
		for (const key of pr.tickets.length ? pr.tickets : [NO_TICKET]) {
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key)!.push(pr);
		}
	}
	const keys = [...groups.keys()].sort((a, b) => {
		if (a === NO_TICKET) return 1;
		if (b === NO_TICKET) return -1;
		return a.localeCompare(b, undefined, { numeric: true });
	});
	return new Map(keys.map((k) => [k, groups.get(k)!]));
}

function formatPlain(snap: PrsSnapshot): string {
	if (snap.prs.length === 0) return "No PRs recorded for this session.";
	const out: string[] = [];
	for (const [key, prs] of groupByTicket(snap.prs)) {
		if (key === NO_TICKET) out.push("No ticket");
		else out.push(`${key}${snap.ticketSummaries[key] ? ` (${snap.ticketSummaries[key]})` : ""} ${JIRA_BROWSE}${key}`);
		for (const pr of prs) {
			const meta = [pr.state, pr.title].filter(Boolean).join(", ");
			out.push(`  ${prLabel(pr)}${meta ? ` (${meta})` : ""} ${pr.url}`);
		}
	}
	return out.join("\n");
}

function stateBadge(state: PrState | undefined, theme: Theme): string {
	switch (state) {
		case "merged":
			return theme.fg("accent", "merged");
		case "closed":
			return theme.fg("error", "closed");
		case "draft":
			return theme.fg("dim", "draft");
		case "open":
			return theme.fg("success", "open");
		default:
			return "";
	}
}

function renderLines(snap: PrsSnapshot, theme: Theme, width: number): string[] {
	const lines: string[] = [""];
	const title = theme.fg("accent", " Session PRs ");
	lines.push(theme.fg("borderMuted", "───") + title + theme.fg("borderMuted", "─".repeat(Math.max(0, width - 16))));
	lines.push("");

	if (snap.prs.length === 0) {
		lines.push(`  ${theme.fg("dim", "No PRs recorded. Ask the agent to add them, or /prs add <url> [KEY...]")}`);
	} else {
		let index = 0;
		const numbered = new Map(snap.prs.map((pr) => [pr.url, ++index]));
		for (const [key, prs] of groupByTicket(snap.prs)) {
			if (key === NO_TICKET) {
				lines.push(`  ${theme.fg("muted", theme.bold("No ticket"))}`);
			} else {
				const summary = snap.ticketSummaries[key];
				lines.push(
					`  ${hyperlink(theme.fg("accent", theme.bold(key)), JIRA_BROWSE + key)}` +
						(summary ? ` ${theme.fg("muted", summary)}` : ""),
				);
			}
			for (const pr of prs) {
				const n = theme.fg("dim", `${numbered.get(pr.url)}.`.padStart(3));
				const link = hyperlink(theme.fg("text", prLabel(pr)), pr.url);
				const badge = stateBadge(pr.state, theme);
				const prTitle = pr.title ? theme.fg("muted", pr.title) : "";
				lines.push(`  ${n} ${[link, badge, prTitle].filter(Boolean).join("  ")}`);
			}
			lines.push("");
		}
	}

	const keyHint = snap.prs.length > 1 ? `1-${Math.min(snap.prs.length, 10) % 10}` : "1";
	const hint = snap.prs.length
		? `Press ${keyHint} or click a PR to open it · Escape to close`
		: "Escape to close";
	lines.push(`  ${theme.fg("dim", hint)}`);
	lines.push("");
	return lines.map((l) => truncateToWidth(l, width));
}

export default function (pi: ExtensionAPI) {
	let snap: PrsSnapshot = { prs: [], ticketSummaries: {} };

	const clone = (): PrsSnapshot => ({
		prs: snap.prs.map((p) => ({ ...p, tickets: [...p.tickets] })),
		ticketSummaries: { ...snap.ticketSummaries },
	});

	const reconstruct = (ctx: ExtensionContext) => {
		snap = { prs: [], ticketSummaries: {} };
		for (const entry of ctx.sessionManager.getBranch()) {
			let data: PrsSnapshot | undefined;
			if (entry.type === "custom" && entry.customType === ENTRY_TYPE) {
				data = entry.data as PrsSnapshot | undefined;
			} else if (
				entry.type === "message" &&
				entry.message.role === "toolResult" &&
				entry.message.toolName === TOOL_NAME
			) {
				data = entry.message.details as ToolDetails | undefined;
			}
			if (data?.prs) snap = { prs: data.prs, ticketSummaries: data.ticketSummaries ?? {} };
		}
	};

	pi.on("session_start", async (_e, ctx) => reconstruct(ctx));
	pi.on("session_tree", async (_e, ctx) => reconstruct(ctx));

	const upsert = (
		ref: string,
		fields: { tickets?: string[]; title?: string; state?: PrState },
		mode: "add" | "update",
	): { pr?: SessionPr; error?: string } => {
		const parsed = parsePrRef(ref);
		if (!parsed) return { error: `Not a PR URL or owner/repo#N: ${ref}` };
		const existing = snap.prs.find((p) => p.url === parsed.url);
		if (!existing && mode === "update") return { error: `${parsed.url} is not recorded` };

		const pr: SessionPr = existing ?? { ...parsed, tickets: [] };
		if (fields.title !== undefined) pr.title = fields.title;
		if (fields.state !== undefined) pr.state = fields.state;
		if (fields.tickets !== undefined) pr.tickets = normalizeTickets(fields.tickets);
		else if (!existing) pr.tickets = extractTickets(pr.title);
		if (!existing) snap.prs.push(pr);
		return { pr };
	};

	const remove = (ref: string): { removed?: SessionPr; error?: string } => {
		const asIndex = /^\d+$/.test(ref.trim()) ? Number(ref) - 1 : -1;
		const url = parsePrRef(ref)?.url;
		const i = asIndex >= 0 && !url ? asIndex : snap.prs.findIndex((p) => p.url === url);
		if (i < 0 || i >= snap.prs.length) return { error: `No recorded PR matches ${ref}` };
		const [removed] = snap.prs.splice(i, 1);
		return { removed };
	};

	const persist = () => pi.appendEntry(ENTRY_TYPE, clone());

	pi.registerTool({
		name: TOOL_NAME,
		label: "Session PRs",
		description:
			"Record pull requests related to this session, grouped by Jira ticket. The user views them with /prs. " +
			"Actions: add (url, tickets?, title?, state?), update (url, fields to change), remove (url), list.",
		promptSnippet: "Record PRs related to this session (shown to the user via /prs)",
		promptGuidelines: [
			"Use session_prs to add every PR you open, and any existing PR the session's work centers on, with its Jira ticket(s), title and state; update its state when it merges or closes.",
		],
		parameters: Params,
		executionMode: "sequential",

		async execute(_id, params) {
			let changed = false;
			// Calls made from codemode leave no tool result in the session file, so
			// the result details alone would not survive a reload.
			const done = (text: string, error?: string) => {
				if (changed || (!error && params.action !== "list")) persist();
				return result(text, error);
			};
			const result = (text: string, error?: string) => ({
				content: [{ type: "text" as const, text }],
				details: { action: params.action, ...clone(), error } as ToolDetails,
				isError: error ? true : undefined,
			});

			if (params.ticket_summaries) {
				for (const [k, v] of Object.entries(params.ticket_summaries)) {
					const [key] = normalizeTickets([k]);
					if (key && v.trim()) {
						snap.ticketSummaries[key] = v.trim();
						changed = true;
					}
				}
			}

			switch (params.action) {
				case "list":
					return done(formatPlain(snap));
				case "add":
				case "update": {
					if (!params.url) return done(`Error: url required for ${params.action}`, "url required");
					const { pr, error } = upsert(params.url, params, params.action);
					if (error || !pr) return done(`Error: ${error}`, error);
					const tickets = pr.tickets.length ? pr.tickets.join(", ") : "no ticket";
					return done(`Recorded ${prLabel(pr)} under ${tickets}`);
				}
				case "remove": {
					if (!params.url) return done("Error: url required for remove", "url required");
					const { removed, error } = remove(params.url);
					if (error || !removed) return done(`Error: ${error}`, error);
					return done(`Removed ${prLabel(removed)}`);
				}
			}
		},

		renderCall(args, theme) {
			let text = theme.fg("toolTitle", theme.bold("session_prs ")) + theme.fg("muted", args.action);
			const parsed = args.url ? parsePrRef(args.url) : undefined;
			if (parsed) text += " " + hyperlink(theme.fg("accent", `${parsed.repo}/pull/${parsed.number}`), parsed.url);
			else if (args.url) text += ` ${theme.fg("accent", args.url)}`;
			if (args.tickets?.length) text += ` ${theme.fg("dim", args.tickets.join(", "))}`;
			return new Text(text, 0, 0);
		},

		renderResult(result, _opts, theme) {
			const d = result.details as ToolDetails | undefined;
			const first = result.content[0];
			const msg = first?.type === "text" ? first.text : "";
			if (d?.error) return new Text(theme.fg("error", msg), 0, 0);
			if (d?.action === "list") return new Text(theme.fg("muted", `${d.prs.length} PR(s) recorded · /prs to view`), 0, 0);
			return new Text(theme.fg("success", "✓ ") + theme.fg("muted", msg), 0, 0);
		},
	});

	pi.registerCommand("prs", {
		description: "Show PRs for this session grouped by ticket (add <url> [KEY...] | rm <url|n>)",
		getArgumentCompletions: (prefix) => {
			const parts = prefix.split(/\s+/);
			if (parts.length <= 1) {
				return ["add", "rm"].filter((s) => s.startsWith(parts[0] ?? "")).map((s) => ({ value: s, label: s }));
			}
			if (parts[0] === "rm" && parts.length === 2) {
				return snap.prs
					.map((pr, i) => ({ value: `rm ${i + 1}`, label: `${i + 1}`, description: prLabel(pr) }))
					.filter((item) => item.value.startsWith(prefix));
			}
			return null;
		},
		handler: async (args, ctx) => {
			const [sub, ...rest] = args.trim().split(/\s+/).filter(Boolean);

			if (sub === "add") {
				const [ref, ...tickets] = rest;
				if (!ref) return ctx.ui.notify("Usage: /prs add <url|owner/repo#N> [KEY...]", "error");
				const { pr, error } = upsert(ref, tickets.length ? { tickets } : {}, "add");
				if (error || !pr) return ctx.ui.notify(error ?? "Failed to add", "error");
				persist();
				return ctx.ui.notify(`Recorded ${prLabel(pr)} under ${pr.tickets.join(", ") || "no ticket"}`, "info");
			}

			if (sub === "rm" || sub === "remove") {
				if (!rest[0]) return ctx.ui.notify("Usage: /prs rm <url|n>", "error");
				const { removed, error } = remove(rest[0]);
				if (error || !removed) return ctx.ui.notify(error ?? "Failed to remove", "error");
				persist();
				return ctx.ui.notify(`Removed ${prLabel(removed)}`, "info");
			}

			if (sub) return ctx.ui.notify(`Unknown subcommand: ${sub}`, "error");

			if (ctx.mode !== "tui") return ctx.ui.notify(formatPlain(snap), "info");

			const view = clone();
			await ctx.ui.custom<void>((_tui, theme, _kb, done) => {
				let cachedWidth: number | undefined;
				let cachedLines: string[] | undefined;
				return {
					render(width: number) {
						if (cachedLines && cachedWidth === width) return cachedLines;
						cachedWidth = width;
						cachedLines = renderLines(view, theme, width);
						return cachedLines;
					},
					handleInput(data: string) {
						if (/^[0-9]$/.test(data)) {
							const pr = view.prs[data === "0" ? 9 : Number(data) - 1];
							if (pr) void pi.exec(process.platform === "darwin" ? "open" : "xdg-open", [pr.url]);
							return;
						}
						if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c") || matchesKey(data, "q")) done();
					},
					invalidate() {
						cachedWidth = undefined;
						cachedLines = undefined;
					},
				};
			});
		},
	});
}
