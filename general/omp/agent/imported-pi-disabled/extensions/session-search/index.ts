/**
 * Semantic search over past sessions, ported from the opencode session-search
 * plugin. Everything under `lib/` is carried over as-is -- the indexer,
 * digester, BM25 and vector scoring, reranker and gateway client were already
 * free of opencode, and `createIndexer` takes its session access as injected
 * functions. Only two library edits were needed: the data directory moved out
 * of opencode's tree, and the tool description told the model to resume with
 * `opencode -s <id>`. The opencode TUI formatter was dropped rather than ported.
 *
 * Three differences from the opencode version, all downstream of pi having no
 * server:
 *
 *   1. No singleton. opencode shared one indexer across plugin instances and
 *      reached session data through whichever instance still had a live `ctx`
 *      (its `owners` map and `viaOwner` retry). Pi reads sessions straight off
 *      disk, so that coordination layer is simply gone.
 *
 *   2. Indexing is bounded by process life. opencode's indexer swept forever
 *      inside a long-lived server; a pi process exits when its work is done.
 *      The indexer starts with the session and stops with it, and a search
 *      waits briefly when the index is cold. Digests and embeddings are cached
 *      on disk by fingerprint, so this is only expensive for sessions that are
 *      new or have changed -- the rest are skipped.
 *
 *   3. No agent allowlist. opencode gated the tool with `checkAgent`; pi
 *      expresses that through each agent's `tools:` frontmatter.
 *
 * The inference client is independent of pi's provider config: `lib/llm.js`
 * calls the OpenAI-compatible endpoint configured in `lib/config.js` (baseUrl),
 * using a small chat model for digests and reranking and an embedding model for
 * vectors.
 */

import { readFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { parseOptions } from "./lib/config.js";
import { createFileStore } from "./lib/file-store.js";
import { createIndexStore } from "./lib/index-store.js";
import { createIndexer } from "./lib/indexer.js";
import { makeClient } from "./lib/llm.js";
import { rerankWith } from "./lib/rerank.js";
import { pickSession } from "./lib/picker.js";
import { createSearcher } from "./lib/search.js";
import { canTakeOverTab, resumeCommand, takeOverTab } from "./lib/takeover.js";
import { formatToolResults, note, normalizeToolInput, TOOL_DESCRIPTION } from "./lib/tool-format.js";

/** How long a cold search waits for a first index pass before answering with what it has. */
const COLD_START_GRACE_MS = 15_000;
const POLL_MS = 250;

const OPTIONS = parseOptions({
	// A pi process is short-lived, so there is no point deferring the first
	// sweep as long as a long-running server could.
	startDelayMs: 1500,
});

/**
 * Convert a pi session entry into the shape `lib/` expects.
 *
 * Three shape differences matter:
 *   - `splitMessages` keys off `type: "user" | "assistant"`, not pi's `role`.
 *   - `docbuilder` reads tool arguments from `part.input`, where pi puts them
 *     on `part.arguments` under `type: "toolCall"`.
 *   - user messages are expected to carry a flat `text` string. The indexer
 *     tests it to decide whether a session has enough content to index at all,
 *     so a message with only `content[]` is treated as empty and skipped.
 *
 * Normalizing here keeps the library files unmodified.
 */
function adaptEntry(entry: any): any | undefined {
	if (entry?.type === "compaction" && typeof entry.summary === "string" && entry.summary.trim()) {
		return { id: entry.id, type: "compaction", summary: entry.summary };
	}
	if (entry?.type !== "message") return undefined;

	const role = entry.message?.role;
	if (role !== "user" && role !== "assistant") return undefined;

	const raw = entry.message.content;
	const content = Array.isArray(raw)
		? raw.map((part: any) =>
				part?.type === "toolCall" ? { type: "tool", name: part.name, input: part.arguments } : part,
			)
		: typeof raw === "string"
			? [{ type: "text", text: raw }]
			: [];

	const text = content
		.filter((part: any) => part?.type === "text" && typeof part.text === "string")
		.map((part: any) => part.text)
		.join("\n")
		.trim();

	return { id: entry.id, type: role, content, text };
}

async function readSessionMessages(sessionPath: string): Promise<any[]> {
	const contents = await readFile(sessionPath, "utf-8");
	const messages: any[] = [];
	for (const line of contents.split("\n")) {
		if (!line.startsWith("{")) continue;
		try {
			const adapted = adaptEntry(JSON.parse(line));
			if (adapted) messages.push(adapted);
		} catch {
			// One unparseable line should not cost the whole transcript.
		}
	}
	return messages;
}

function toSessionRecord(info: any): any {
	return {
		id: info.id,
		title: info.name || info.firstMessage || "",
		// The indexer treats a session with a parent as a child and skips its
		// digest unless digestChildren is on; pi records forks by parent path.
		parentID: info.parentSessionPath ? path.basename(info.parentSessionPath) : undefined,
		location: { directory: info.cwd || "" },
		time: { created: info.created?.getTime?.() ?? 0, updated: info.modified?.getTime?.() ?? 0 },
	};
}

export default function (pi: ExtensionAPI) {
	const store = createFileStore({ dir: OPTIONS.dataDir, embedModel: OPTIONS.embedModel });
	const index = createIndexStore({ embedModel: OPTIONS.embedModel });

	/** Session file path by id, filled during listing so message reads can find the file. */
	const pathById = new Map<string, string>();

	const remember = (info: any) => {
		pathById.set(info.id, info.path);
		return info;
	};

	async function* listSessions() {
		for (const info of await SessionManager.listAll()) {
			yield toSessionRecord(remember(info));
		}
	}

	async function getSession(id: string) {
		const all = await SessionManager.listAll();
		const found = all.find((s: any) => s.id === id);
		if (!found) throw new Error(`session not found: ${id}`);
		return toSessionRecord(remember(found));
	}

	async function getMessages(id: string) {
		if (!pathById.has(id)) await getSession(id);
		const sessionPath = pathById.get(id);
		if (!sessionPath) throw new Error(`session not found: ${id}`);
		return readSessionMessages(sessionPath);
	}

	const token = () => process.env.SESSION_SEARCH_API_KEY;

	const indexer = createIndexer({
		opts: OPTIONS,
		store,
		index,
		listSessions,
		getMessages,
		getSession,
		llm: () => {
			const t = token();
			const client = makeClient({ baseUrl: OPTIONS.baseUrl, token: t });
			return { hasToken: Boolean(t), chat: client.chat, embed: client.embed };
		},
		now: Date.now,
		log: () => {},
		codeVersion: "pi-1",
	});

	const searchClient = () => {
		const t = token();
		if (!t) throw new Error("SESSION_SEARCH_API_KEY is not set; session search needs it to embed the query");
		return makeClient({ baseUrl: OPTIONS.baseUrl, token: t, maxRetries: 1 });
	};

	const search = createSearcher({
		index,
		opts: OPTIONS,
		status: () => {
			const st = indexer.status();
			return { indexed: st.indexed, total: st.total, building: st.state === "indexing" };
		},
		embedQuery: async (text: string, { signal }: any) => {
			const [vec] = await searchClient().embed({
				model: OPTIONS.embedModel,
				inputs: [text],
				signal,
				timeoutMs: 3000,
			});
			return vec;
		},
		rerank: (query: string, candidates: any, { signal }: any) =>
			rerankWith(searchClient().fallbackChat, OPTIONS.rerankModels, {
				query,
				candidates,
				signal,
				timeoutMs: OPTIONS.rerankTimeoutMs,
			}),
	}).search;

	let started = false;
	const start = () => {
		if (started) return;
		started = true;
		indexer.start();
	};

	/**
	 * Give a cold index a moment to populate before searching.
	 *
	 * On a warm cache the first sweep finishes almost immediately, so this
	 * usually returns at once. It is capped deliberately: answering from a
	 * partial index beats blocking the turn on a full rebuild.
	 */
	async function waitForIndex(signal?: AbortSignal): Promise<void> {
		const deadline = Date.now() + COLD_START_GRACE_MS;
		while (Date.now() < deadline && !signal?.aborted) {
			const st = indexer.status();
			if (st.indexed > 0 && st.state !== "indexing") return;
			await new Promise((resolve) => setTimeout(resolve, POLL_MS));
		}
	}

	pi.on("session_start", () => start());
	pi.on("session_shutdown", async () => {
		try {
			indexer.stop();
		} catch {}
		try {
			await store.flush();
		} catch {}
	});

	pi.registerTool({
		name: "session_search",
		label: "Search sessions",
		description: TOOL_DESCRIPTION,
		parameters: Type.Object({
			query: Type.String({
				description: "What to look for: a topic, a paraphrase of the work, a ticket key, or part of a title",
			}),
			limit: Type.Optional(Type.Number({ description: "Max results, 1-10 (default 5)" })),
			directory: Type.Optional(Type.String({ description: "Only sessions in this directory or below (absolute path)" })),
			rerank: Type.Optional(
				Type.Boolean({ description: "Use an LLM to rerank top candidates (slower, better for vague queries)" }),
			),
		}),
		async execute(_toolCallId, params: any, signal) {
			start();
			await waitForIndex(signal);
			const response = await search(normalizeToolInput(params));
			return {
				content: [{ type: "text", text: formatToolResults(response, { home: os.homedir() }) }],
				details: response,
			};
		},
	});

	pi.registerCommand("session-search", {
		description:
			"Search past sessions semantically (usage: /session-search <query>); press a number to resume that session in the current tab",
		handler: async (args, ctx: any) => {
			const query = args.trim();
			start();
			if (!query) {
				const st = indexer.status();
				ctx.ui.notify(`session-search: ${st.indexed}/${st.total} indexed (${st.state}). Pass a query to search.`, "info");
				return;
			}
			await waitForIndex();
			const response = await search(normalizeToolInput({ query, limit: 10 }));
			if (response.results.length === 0) {
				ctx.ui.notify("No matching sessions found.", "info");
				return;
			}
			if (ctx.mode !== "tui") {
				ctx.ui.notify(formatToolResults(response, { home: os.homedir() }), "info");
				return;
			}

			const canResumeInTab = canTakeOverTab();
			const picked = await pickSession(ctx, response, os.homedir(), { query, note: note(response), canResumeInTab });
			if (picked === null) return;

			const target = response.results[picked];
			if (target.sessionID === ctx.sessionManager.getSessionId?.()) {
				ctx.ui.notify("That is the current session.", "info");
				return;
			}
			if (canResumeInTab) {
				const { started } = await takeOverTab({ sessionId: target.sessionID, directory: target.directory });
				if (started) return;
			}
			ctx.ui.notify(`Run: ${resumeCommand(target.sessionID, target.directory)}`, "info");
		},
	});
}
