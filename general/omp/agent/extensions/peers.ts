/**
 * Lets interactive pi sessions (each typically in its own Rex pane) find each
 * other, message each other and get replies back.
 *
 * - Each live session owns <base>/<instanceId>/ with an info.json (who it is,
 *   idle or busy, its Rex session and block) and an inbox/ directory. <base> is
 *   $PI_PEERS_DIR or ~/.pi/agent/run/peers. Dead pids are pruned on listing.
 * - Messages travel as files dropped into the recipient's inbox, not through
 *   `rex send`: typing into another agent's editor would collide with whatever
 *   the user is drafting there, and gives no way to tell when the agent is done.
 *   The recipient injects the message as a user message; if the sender asked
 *   for a reply, the recipient's last assistant message is sent back when it
 *   settles, and the sender receives it as a message that starts a new turn.
 * - REX_SESSION scopes discovery: peer_list shows only panes in the same Rex
 *   session unless asked for all. REX_BLOCK lets the caller `rex capture` a peer.
 * - Only sessions with a UI register or watch anything, so subagent and
 *   print-mode runs stay invisible.
 * - /reload-all (typed /reload is redirected here by opencode-keys.ts) drops a
 *   control message into every other peer's inbox, then reloads this session.
 *   The peer_reload tool does the same for peers only. Control messages are
 *   handled inside the extension and never reach the LLM; a peer reloads
 *   itself at once if idle, or when its current turn ends if busy.
 * - <base>/links.jsonl is an append-only record of relationships between
 *   sessions (fork/new from another session, a tab spawned from another
 *   session, messages sent). It outlives the instances, and peer_tree combines
 *   it with the live registry. peer_screen captures a peer's pane through
 *   `rex capture` (the last N lines of screen and scrollback).
 */

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createRex } from "./rex-tools/rex.ts";

type Delivery = "followUp" | "steer";

interface PeerInfo {
	instanceId: string;
	pid: number;
	sessionId: string;
	sessionFile: string | null;
	name?: string;
	cwd: string;
	rexSession: string | null;
	rexBlock: string | null;
	status: "idle" | "busy";
	updatedAt: string;
}

interface PeerFrom {
	instanceId: string;
	sessionId: string;
	name?: string;
	rexBlock: string | null;
}

interface ControlMessage {
	kind: "control";
	action: string;
	from: PeerFrom;
	sentAt: string;
}

interface PeerMessage {
	id: string;
	kind: "message" | "reply";
	from: PeerFrom;
	text: string;
	wantReply?: boolean;
	delivery?: Delivery;
	inReplyTo?: string;
	sentAt: string;
}

interface LinkEnd {
	sessionId: string;
	sessionFile?: string;
	name?: string;
}

type LinkKind = "fork" | "spawn" | "message";

interface Link {
	from: LinkEnd;
	to: LinkEnd;
	kind: LinkKind;
	at: string;
}

interface PendingReply {
	toInstance: string;
	inReplyTo: string;
}

const BASE_DIR = process.env.PI_PEERS_DIR ?? path.join(os.homedir(), ".omp", "agent", "run", "peers");
const REPLY_CLIP = 8000;
const READ_CLIP = 1500;
const READ_DEFAULT = 10;
const READ_MAX = 50;
const MIN_PREFIX = 6;
const LINK_KINDS: LinkKind[] = ["fork", "spawn", "message"];
const PARENT_KINDS: LinkKind[] = ["fork", "spawn"];
const CLAIM_DIR = path.join(BASE_DIR, "claims");
const CLAIM_TTL_MS = 10 * 60_000;
const SCREEN_DEFAULT = 40;
const SCREEN_MAX = 200;
const TREE_MAX_ANCESTORS = 5;
const TREE_MAX_CHILDREN = 20;

const id8 = (sessionId: string | undefined) => (sessionId ?? "").slice(0, 8);
const label = (name: string | undefined, sessionId: string | undefined) => name || id8(sessionId);

function clip(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)}\n[clipped, ${text.length - max} more characters]` : text;
}

function tilde(dir: string): string {
	const home = os.homedir();
	return dir === home || dir.startsWith(`${home}${path.sep}`) ? `~${dir.slice(home.length)}` : dir;
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (err: any) {
		return err?.code !== "ESRCH";
	}
}

function writeAtomic(file: string, tmp: string, data: string) {
	fs.writeFileSync(tmp, data);
	fs.renameSync(tmp, file);
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((part: any) => part?.type === "text" && typeof part.text === "string")
		.map((part: any) => part.text)
		.join("\n");
}

function describe(peer: PeerInfo, relation?: string): string {
	return [
		peer.name || "(unnamed)",
		id8(peer.sessionId),
		peer.status,
		tilde(peer.cwd),
		`block ${peer.rexBlock ?? "none"}`,
		...(relation ? [relation] : []),
	].join(" | ");
}

function linksFile(): string {
	return path.join(BASE_DIR, "links.jsonl");
}

function readLinks(): Link[] {
	let raw: string;
	try {
		raw = fs.readFileSync(linksFile(), "utf8");
	} catch {
		return [];
	}
	const links: Link[] = [];
	for (const line of raw.split("\n")) {
		if (!line.trim()) continue;
		try {
			const link = JSON.parse(line) as Link;
			if (link?.from?.sessionId && link.to?.sessionId && LINK_KINDS.includes(link.kind)) links.push(link);
		} catch {}
	}
	return links;
}

function recordLink(from: LinkEnd, to: LinkEnd, kind: Link["kind"]) {
	if (!from.sessionId || !to.sessionId) return;
	if (readLinks().some((l) => l.from.sessionId === from.sessionId && l.to.sessionId === to.sessionId && l.kind === kind)) return;
	fs.mkdirSync(BASE_DIR, { recursive: true });
	fs.appendFileSync(linksFile(), `${JSON.stringify({ from, to, kind, at: new Date().toISOString() })}\n`);
}

let currentInstance: string | undefined;

/** Record that a Rex pane running a pi binary was created from this session, for the child to adopt. */
export function claimSpawn(blockId: string): void {
	if (!currentInstance || !blockId) return;
	let parent: PeerInfo;
	try {
		parent = JSON.parse(fs.readFileSync(path.join(BASE_DIR, currentInstance, "info.json"), "utf8")) as PeerInfo;
	} catch {
		return;
	}
	try {
		fs.mkdirSync(CLAIM_DIR, { recursive: true });
		const claim = {
			parent: { sessionId: parent.sessionId, sessionFile: parent.sessionFile ?? undefined, name: parent.name, instanceId: parent.instanceId },
			at: new Date().toISOString(),
		};
		fs.writeFileSync(path.join(CLAIM_DIR, `${blockId.replace(/[^\w.-]/g, "_")}.json`), JSON.stringify(claim));
	} catch {}
}

function adoptSpawnClaim(rexBlock: string | null, me: PeerInfo): void {
	if (!rexBlock) return;
	const file = path.join(CLAIM_DIR, `${rexBlock.replace(/[^\w.-]/g, "_")}.json`);
	let claim: { parent?: LinkEnd & { instanceId?: string }; at?: string };
	try {
		claim = JSON.parse(fs.readFileSync(file, "utf8"));
	} catch {
		return;
	}
	fs.rmSync(file, { force: true });
	const at = claim.at ? Date.parse(claim.at) : Number.NaN;
	if (!claim.parent?.sessionId || Number.isNaN(at) || Date.now() - at > CLAIM_TTL_MS) return;
	recordLink(
		{ sessionId: claim.parent.sessionId, sessionFile: claim.parent.sessionFile, name: claim.parent.name },
		{ sessionId: me.sessionId, sessionFile: me.sessionFile ?? undefined, name: me.name },
		"spawn",
	);
}

function sessionIdOfFile(file: string): string {
	try {
		const first = fs.readFileSync(file, "utf8").split("\n", 1)[0];
		const header = JSON.parse(first);
		if (header?.type === "session" && typeof header.id === "string" && header.id) return header.id;
	} catch {}
	return file;
}

function relationsOf(me: PeerInfo, peers: PeerInfo[], links: Link[]): Map<string, string> {
	const out = new Map<string, string>();
	for (const peer of peers) {
		if (peer.sessionId === me.sessionId) continue;
		const rels: string[] = [];
		if (links.some((l) => PARENT_KINDS.includes(l.kind) && l.from.sessionId === me.sessionId && l.to.sessionId === peer.sessionId)) rels.push("child");
		if (me.rexSession && peer.rexSession === me.rexSession) rels.push("sibling");
		if (links.some((l) => l.kind === "message" && ((l.from.sessionId === me.sessionId && l.to.sessionId === peer.sessionId) || (l.to.sessionId === me.sessionId && l.from.sessionId === peer.sessionId)))) rels.push("messaged");
		if (rels.length) out.set(peer.sessionId, rels.join(", "));
	}
	return out;
}

function treeText(me: PeerInfo, peers: PeerInfo[], links: Link[]): string {
	const live = new Map(peers.map((p) => [p.sessionId, p]));
	const names = new Map<string, string>();
	for (const l of links) {
		if (l.from.name) names.set(l.from.sessionId, l.from.name);
		if (l.to.name) names.set(l.to.sessionId, l.to.name);
	}
	const line = (indent: number, prefix: string, sessionId: string, relation: string) => {
		const peer = live.get(sessionId);
		const parts = [
			peer?.name || names.get(sessionId) || "(unnamed)",
			`session ${id8(sessionId)}`,
			relation,
			peer ? "live" : "gone",
		];
		if (peer?.rexBlock) parts.push(`rex ${peer.rexBlock}`);
		if (peer?.cwd) parts.push(tilde(peer.cwd));
		return `${"  ".repeat(indent)}${prefix}${parts.join(" · ")}`;
	};

	const shown = new Set([me.sessionId]);
	const ancestors: { sessionId: string; kind: string }[] = [];
	for (let cur = me.sessionId; ancestors.length < TREE_MAX_ANCESTORS; ) {
		const edge = links.find((l) => PARENT_KINDS.includes(l.kind) && l.to.sessionId === cur && !shown.has(l.from.sessionId));
		if (!edge) break;
		cur = edge.from.sessionId;
		shown.add(cur);
		ancestors.push({ sessionId: cur, kind: edge.kind });
	}
	ancestors.reverse();

	const children: string[] = [];
	for (const l of links) {
		if (children.length >= TREE_MAX_CHILDREN) break;
		if (PARENT_KINDS.includes(l.kind) && l.from.sessionId === me.sessionId && !shown.has(l.to.sessionId)) {
			shown.add(l.to.sessionId);
			children.push(l.to.sessionId);
		}
	}

	const messaged = new Set<string>();
	for (const l of links) {
		if (l.kind !== "message") continue;
		if (l.from.sessionId === me.sessionId) messaged.add(l.to.sessionId);
		else if (l.to.sessionId === me.sessionId) messaged.add(l.from.sessionId);
	}
	const messagedSuffix = (sessionId: string) => (messaged.has(sessionId) ? ", messaged" : "");

	const lines: string[] = [];
	ancestors.forEach((a, i) => lines.push(line(i, "↑ ", a.sessionId, `${a.kind} parent${messagedSuffix(a.sessionId)}`)));
	const depth = ancestors.length;
	lines.push(line(depth, "", me.sessionId, "this"));
	for (const sessionId of children) lines.push(line(depth + 1, "↓ ", sessionId, `child${messagedSuffix(sessionId)}`));
	for (const peer of peers) {
		if (shown.has(peer.sessionId) || !me.rexSession || peer.rexSession !== me.rexSession) continue;
		shown.add(peer.sessionId);
		lines.push(line(depth + 1, "", peer.sessionId, `sibling${messagedSuffix(peer.sessionId)}`));
	}
	for (const sessionId of messaged) {
		if (shown.has(sessionId)) continue;
		shown.add(sessionId);
		lines.push(line(depth + 1, "", sessionId, "messaged"));
	}
	if (lines.length === 1) return "Nothing to show: this session has no links to other sessions and no siblings in its Rex session.";
	lines.push("peer_send, peer_read and peer_screen take the same session ids, names and Rex block ids shown here.");
	return lines.join("\n");
}

function listPeers(): PeerInfo[] {
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(BASE_DIR, { withFileTypes: true });
	} catch {
		return [];
	}
	const peers: PeerInfo[] = [];
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		const dir = path.join(BASE_DIR, entry.name);
		let info: PeerInfo;
		try {
			info = JSON.parse(fs.readFileSync(path.join(dir, "info.json"), "utf8"));
		} catch {
			continue;
		}
		if (typeof info?.pid !== "number" || !info.instanceId) continue;
		if (!isAlive(info.pid)) {
			fs.rmSync(dir, { recursive: true, force: true });
			continue;
		}
		peers.push(info);
	}
	return peers;
}

function resolvePeer(to: string, peers: PeerInfo[], selfId: string): PeerInfo {
	const query = to.trim();
	const lower = query.toLowerCase();
	const tiers: ((peer: PeerInfo) => boolean)[] = [
		(p) => p.sessionId === query,
		(p) => query.length >= MIN_PREFIX && !!p.sessionId?.startsWith(query),
		(p) => !!p.name && p.name.toLowerCase() === lower,
		(p) => p.rexBlock === query,
	];
	for (const tier of tiers) {
		const matches = peers.filter(tier);
		if (matches.length > 1) {
			throw new Error(`"${to}" matches ${matches.length} peers; use a longer session id:\n${matches.map(describe).join("\n")}`);
		}
		if (matches.length === 1) {
			if (matches[0].instanceId === selfId) throw new Error(`"${to}" is this session; peers cannot message themselves`);
			return matches[0];
		}
	}
	const others = peers.filter((p) => p.instanceId !== selfId);
	throw new Error(
		`no live peer matches "${to}" (try a session id of at least ${MIN_PREFIX} characters, a session name or a Rex block id).` +
			(others.length ? `\nLive peers:\n${others.map(describe).join("\n")}` : "\nNo other peers are running."),
	);
}

function readTranscript(file: string, limit: number): string[] {
	const lines = fs.readFileSync(file, "utf8").split("\n");
	const out: string[] = [];
	for (const line of lines) {
		if (!line.trim()) continue;
		let entry: any;
		try {
			entry = JSON.parse(line);
		} catch {
			continue;
		}
		const role = entry?.message?.role;
		if (entry?.type !== "message" || (role !== "user" && role !== "assistant")) continue;
		const text = textOf(entry.message.content).trim();
		if (text) out.push(`${role}: ${clip(text, READ_CLIP)}`);
	}
	return out.slice(-limit);
}

export default function (pi: ExtensionAPI) {
	const instanceId = `${process.pid}-${randomBytes(3).toString("hex")}`;
	const dir = path.join(BASE_DIR, instanceId);
	const inbox = path.join(dir, "inbox");
	const rexSession = process.env.REX_SESSION ?? null;
	const rexBlock = process.env.REX_BLOCK ?? null;

	let ctxRef: ExtensionContext | undefined;
	let registered = false;
	let watcher: fs.FSWatcher | undefined;
	let status: PeerInfo["status"] = "idle";
	let name: string | undefined;
	let pending: PendingReply[] = [];
	let reloadQueued = false;

	function self(): PeerInfo {
		if (!registered || !ctxRef) {
			throw new Error("this pi instance is not registered as a peer (only interactive sessions register)");
		}
		const sm = ctxRef.sessionManager;
		return {
			instanceId,
			pid: process.pid,
			sessionId: sm.getSessionId(),
			sessionFile: sm.getSessionFile() ?? null,
			name,
			cwd: sm.getCwd(),
			rexSession,
			rexBlock,
			status,
			updatedAt: new Date().toISOString(),
		};
	}

	function writeInfo() {
		try {
			const file = path.join(dir, "info.json");
			writeAtomic(file, `${file}.tmp`, JSON.stringify(self(), null, 2));
		} catch {}
	}

	function fromBlock(): PeerFrom {
		const me = self();
		return { instanceId, sessionId: me.sessionId, name: me.name, rexBlock: me.rexBlock };
	}

	function linkEndOf(info: { sessionId: string; sessionFile?: string | null; name?: string }): LinkEnd {
		return { sessionId: info.sessionId, sessionFile: info.sessionFile ?? undefined, name: info.name };
	}

	function recordMessageEdge(recipient: string) {
		try {
			const peer: PeerInfo = JSON.parse(fs.readFileSync(path.join(BASE_DIR, recipient, "info.json"), "utf8"));
			recordLink(linkEndOf(self()), linkEndOf(peer), "message");
		} catch {}
	}

	function drop(recipient: string, id: string, payload: PeerMessage | ControlMessage) {
		const file = `${Date.now()}-${id}.json`;
		const recipientInbox = path.join(BASE_DIR, recipient, "inbox");
		try {
			writeAtomic(path.join(recipientInbox, file), path.join(recipientInbox, `.${file}.tmp`), JSON.stringify(payload));
		} catch (err: any) {
			if (err?.code === "ENOENT") throw new Error("that peer is no longer running");
			throw err;
		}
		recordMessageEdge(recipient);
	}

	function sendTo(recipient: string, partial: Pick<PeerMessage, "kind" | "text"> & Partial<PeerMessage>) {
		const id = randomBytes(6).toString("hex");
		drop(recipient, id, { ...partial, id, from: fromBlock(), sentAt: new Date().toISOString() });
	}

	function sendControl(recipient: string, action: string) {
		drop(recipient, randomBytes(6).toString("hex"), {
			kind: "control",
			action,
			from: fromBlock(),
			sentAt: new Date().toISOString(),
		});
	}

	function dispatchReload() {
		pi.sendUserMessage("/reload-self", { expandPromptTemplates: true });
	}

	function scheduleReload(): "queued" | "now" {
		if (status === "busy") {
			reloadQueued = true;
			return "queued";
		}
		dispatchReload();
		return "now";
	}

	function deliver(msg: PeerMessage, ctx: ExtensionContext) {
		const from = label(msg.from.name, msg.from.sessionId);
		if (msg.kind === "reply") {
			pi.sendMessage(
				{
					customType: "peer-reply",
					content: `[Reply from pi session "${from}" (session ${id8(msg.from.sessionId)}) to your message]\n\n${msg.text}`,
					display: true,
				},
				{ triggerTurn: true, deliverAs: "followUp" },
			);
			return;
		}
		const tail = msg.wantReply
			? "Your final reply this run is sent back to it automatically."
			: "It did not ask for a reply.";
		const stamped =
			`[Message from pi session "${from}" (session ${id8(msg.from.sessionId)}, ` +
			`Rex block ${msg.from.rexBlock ?? "none"}). ${tail}]\n\n${msg.text}`;
		if (msg.wantReply) pending.push({ toInstance: msg.from.instanceId, inReplyTo: msg.id });
		pi.sendUserMessage(stamped, ctx.isIdle() ? undefined : { deliverAs: msg.delivery ?? "followUp" });
	}

	function scan() {
		if (!registered || !ctxRef) return;
		let files: string[];
		try {
			files = fs.readdirSync(inbox);
		} catch {
			return;
		}
		files = files.filter((f) => !f.startsWith(".") && f.endsWith(".json")).sort();
		for (const file of files) {
			const full = path.join(inbox, file);
			const claimed = `${full}.claimed`;
			try {
				fs.renameSync(full, claimed);
			} catch {
				continue;
			}
			try {
				const msg = JSON.parse(fs.readFileSync(claimed, "utf8")) as PeerMessage | ControlMessage;
				if (msg?.kind === "control") {
					if (msg.action === "reload") scheduleReload();
				} else if (
					typeof msg?.text === "string" &&
					msg.from?.instanceId &&
					(msg.kind === "message" || msg.kind === "reply")
				) {
					deliver(msg, ctxRef);
				}
			} catch {
			} finally {
				fs.rmSync(claimed, { force: true });
			}
		}
	}

	function lastAssistantText(ctx: ExtensionContext): string {
		const branch = ctx.sessionManager.getBranch() as any[];
		for (let i = branch.length - 1; i >= 0; i--) {
			const message = branch[i]?.type === "message" ? branch[i].message : undefined;
			if (message?.role !== "assistant") continue;
			const text = textOf(message.content).trim();
			return text ? clip(text, REPLY_CLIP) : "(the final assistant message had no text)";
		}
		return "(no assistant reply)";
	}

	function flushReplies(ctx: ExtensionContext) {
		if (pending.length === 0) return;
		const batch = pending;
		pending = [];
		const text = lastAssistantText(ctx);
		for (const reply of batch) {
			if (!fs.existsSync(path.join(BASE_DIR, reply.toInstance, "inbox"))) continue;
			try {
				sendTo(reply.toInstance, { kind: "reply", text, inReplyTo: reply.inReplyTo });
			} catch {}
		}
	}

	function unregister() {
		watcher?.close();
		watcher = undefined;
		registered = false;
		pending = [];
		reloadQueued = false;
		currentInstance = undefined;
		fs.rmSync(dir, { recursive: true, force: true });
	}

	function register(ctx: ExtensionContext) {
		unregister();
		ctxRef = ctx;
		status = "idle";
		name = ctx.sessionManager.getSessionName() || undefined;
		fs.mkdirSync(inbox, { recursive: true });
		registered = true;
		currentInstance = instanceId;
		writeInfo();
		adoptSpawnClaim(rexBlock, self());
		try {
			watcher = fs.watch(inbox, () => scan());
			watcher.on("error", () => {});
		} catch {}
		scan();
	}

	function reloadPeers(targets: PeerInfo[]): string {
		const reached: string[] = [];
		for (const peer of targets) {
			try {
				sendControl(peer.instanceId, "reload");
				reached.push(label(peer.name, peer.sessionId));
			} catch {}
		}
		if (reached.length === 0) return "nothing to reload";
		return `queued a reload for ${reached.length} peer${reached.length === 1 ? "" : "s"} (busy peers reload when their turn ends): ${reached.join(", ")}`;
	}

	function listing(all: boolean): { text: string; peers: PeerInfo[] } {
		const me = self();
		const scoped = !all && me.rexSession;
		const peers = listPeers().filter(
			(p) => p.instanceId !== instanceId && (!scoped || p.rexSession === me.rexSession),
		);
		if (peers.length === 0) {
			const where = scoped ? ` in Rex session ${me.rexSession} (pass all: true to widen)` : "";
			return { text: `No other live pi sessions${where}.`, peers };
		}
		const relations = relationsOf(me, peers, readLinks());
		return { text: peers.map((p) => describe(p, relations.get(p.sessionId))).join("\n"), peers };
	}

	pi.on("session_start", async (event, ctx) => {
		if (!ctx.hasUI) return;
		register(ctx);
		if (event.previousSessionFile && (event.reason === "fork" || event.reason === "new")) {
			try {
				const me = self();
				const previous = event.previousSessionFile;
				recordLink({ sessionId: sessionIdOfFile(previous), sessionFile: previous }, linkEndOf(me), "fork");
			} catch {}
		}
	});

	pi.on("session_shutdown", async () => {
		unregister();
	});

	pi.on("agent_start", async (_event, ctx) => {
		if (!registered) return;
		ctxRef = ctx;
		status = "busy";
		writeInfo();
	});

	pi.on("agent_settled", async (_event, ctx) => {
		if (!registered) return;
		ctxRef = ctx;
		status = "idle";
		writeInfo();
		flushReplies(ctx);
		scan();
		if (reloadQueued) {
			reloadQueued = false;
			dispatchReload();
		}
	});

	pi.on("session_info_changed", async (event, ctx) => {
		if (!registered) return;
		ctxRef = ctx;
		name = event.name || undefined;
		writeInfo();
	});

	pi.registerTool({
		name: "peer_list",
		label: "Peer sessions",
		description:
			"List other live interactive pi sessions: name, session id, idle or busy, working directory and Rex block ID. By default only sessions in the same Rex session as this one (REX_SESSION); pass all: true for every session. The Rex block ID can be used with `rex capture -b <block>` to see that pane's screen. Read-only.",
		parameters: Type.Object({
			all: Type.Optional(Type.Boolean({ description: "List sessions in every Rex session, not just this one" })),
		}),
		async execute(_toolCallId, params: any) {
			const { text, peers } = listing(params.all === true);
			return { content: [{ type: "text", text }], details: { peers } };
		},
	});

	pi.registerTool({
		name: "peer_tree",
		label: "Peer tree",
		description:
			"Show this session's family as indented text: fork ancestors, fork children, other sessions in the same Rex session, and sessions it exchanged messages with, each marked live or gone. Built from the durable link record plus the live registry. Read-only.",
		parameters: Type.Object({}),
		async execute() {
			const text = treeText(self(), listPeers(), readLinks());
			return { content: [{ type: "text", text }], details: {} };
		},
	});

	pi.registerTool({
		name: "peer_send",
		label: "Message peer",
		description:
			"Send a message to another live pi session. Non-blocking: it returns as soon as the message is queued. With reply true (default) the peer's final answer comes back later as a new message that starts a new turn for you when the peer goes idle, so do not poll, wait or sleep for it; carry on or end your turn. `to` is a session id (or prefix of at least 6 characters), exact session name, or Rex block ID from peer_list. The peer sees a stamp naming you, so say what you need and include any context it lacks.",
		parameters: Type.Object({
			to: Type.String({ description: "Session id, session id prefix (6+ chars), session name or Rex block ID" }),
			text: Type.String({ description: "Message for the peer" }),
			reply: Type.Optional(Type.Boolean({ description: "Send the peer's final reply back to you (default true)" })),
			delivery: Type.Optional(
				Type.String({
					description:
						'If the peer is busy: "followUp" (default) waits for its run to finish, "steer" interrupts after its current tool calls',
				}),
			),
		}),
		async execute(_toolCallId, params: any) {
			const to = String(params.to ?? "");
			const text = String(params.text ?? "");
			if (!to.trim() || !text.trim()) throw new Error("to and text must be non-empty");
			const delivery = params.delivery ?? "followUp";
			if (delivery !== "followUp" && delivery !== "steer") throw new Error('delivery must be "followUp" or "steer"');
			const wantReply = params.reply !== false;
			const me = self();
			const peer = resolvePeer(to, listPeers(), me.instanceId);
			sendTo(peer.instanceId, { kind: "message", text, wantReply, delivery });
			const who = `${peer.name || "(unnamed)"} (${id8(peer.sessionId)})`;
			const tail = wantReply
				? "Its reply will arrive as a message that starts a new turn when it goes idle; do not wait for it."
				: "No reply was requested.";
			return {
				content: [{ type: "text", text: `Sent to ${who}, currently ${peer.status}. ${tail}` }],
				details: { to: peer.instanceId, wantReply },
			};
		},
	});

	pi.registerTool({
		name: "peer_read",
		label: "Read peer",
		description:
			"Read the most recent user and assistant messages from another live pi session's transcript, to see what it has been doing without interrupting it. `to` resolves like peer_send. Read-only.",
		parameters: Type.Object({
			to: Type.String({ description: "Session id, session id prefix (6+ chars), session name or Rex block ID" }),
			limit: Type.Optional(Type.Number({ description: `How many recent messages (default ${READ_DEFAULT}, max ${READ_MAX})` })),
		}),
		async execute(_toolCallId, params: any) {
			const me = self();
			const peer = resolvePeer(String(params.to ?? ""), listPeers(), me.instanceId);
			if (!peer.sessionFile) throw new Error("that peer has no session file (ephemeral session)");
			const requested = Number.isFinite(params.limit) ? Math.floor(params.limit) : READ_DEFAULT;
			const limit = Math.min(Math.max(requested, 1), READ_MAX);
			let messages: string[];
			try {
				messages = readTranscript(peer.sessionFile, limit);
			} catch (err: any) {
				throw new Error(`could not read the peer's session file: ${err?.message ?? err}`);
			}
			const text = messages.length ? messages.join("\n\n") : "The peer's transcript has no messages yet.";
			return { content: [{ type: "text", text }], details: { count: messages.length } };
		},
	});

	pi.registerTool({
		name: "peer_screen",
		label: "Peer screen",
		description:
			"Capture another live pi session's terminal pane with `rex capture`: the last N lines of its screen and scrollback, including a run that is still going. `to` resolves like peer_send. Read-only; use peer_read for the transcript instead.",
		parameters: Type.Object({
			to: Type.String({ description: "Session id, session id prefix (6+ chars), session name or Rex block ID" }),
			lines: Type.Optional(Type.Number({ description: `Trailing lines to return (default ${SCREEN_DEFAULT}, max ${SCREEN_MAX})` })),
		}),
		async execute(_toolCallId, params: any) {
			const peer = resolvePeer(String(params.to ?? ""), listPeers(), self().instanceId);
			if (!peer.rexSession || !peer.rexBlock) throw new Error("that peer has no Rex session or block; peer_read reads its transcript instead");
			const requested = Number.isFinite(params.lines) ? Math.floor(params.lines) : SCREEN_DEFAULT;
			const count = Math.min(Math.max(requested, 1), SCREEN_MAX);
			let out: string;
			try {
				out = await createRex().run(["capture", "-s", peer.rexSession, "-b", peer.rexBlock, "--trim"]);
			} catch (err: any) {
				throw new Error(`rex capture failed: ${err?.message ?? err}`);
			}
			const all = out.replace(/\s+$/, "").split("\n");
			const text = all.slice(-count).join("\n");
			return { content: [{ type: "text", text: text || "(the pane is empty)" }], details: { lines: Math.min(count, all.length) } };
		},
	});

	pi.registerTool({
		name: "peer_reload",
		label: "Reload peers",
		description:
			"Reload extensions, skills and prompts in other live pi sessions by sending each a reload request through its inbox. Nothing is typed into their editors, and a busy peer reloads when its current turn ends rather than aborting it. The current session is not reloaded by this tool (tools cannot reload; the user's /reload does that). `to` (session id, prefix of 6+ characters, name or Rex block ID) targets one peer; otherwise every other peer is reloaded (all defaults to true).",
		parameters: Type.Object({
			to: Type.Optional(Type.String({ description: "Session id, session id prefix (6+ chars), session name or Rex block ID" })),
			all: Type.Optional(Type.Boolean({ description: "Reload every other peer (default true; ignored when to is given)" })),
		}),
		async execute(_toolCallId, params: any) {
			const me = self();
			const peers = listPeers();
			const to = typeof params.to === "string" ? params.to.trim() : "";
			let targets: PeerInfo[];
			if (to) targets = [resolvePeer(to, peers, me.instanceId)];
			else if (params.all === false) throw new Error("pass to, or leave all true");
			else targets = peers.filter((p) => p.instanceId !== me.instanceId);
			const text = reloadPeers(targets);
			return { content: [{ type: "text", text }], details: { targets: targets.map((p) => p.instanceId) } };
		},
	});

	pi.registerCommand("reload-self", {
		description: "Reload this session's extensions, skills, prompts and themes",
		handler: async (_args, ctx) => {
			await ctx.reload();
			return;
		},
	});

	pi.registerCommand("reload-all", {
		description: "Reload every other live pi session (busy ones when their turn ends), then this one",
		handler: async (_args, ctx) => {
			let text = "";
			try {
				const me = self();
				const targets = listPeers().filter((p) => p.instanceId !== me.instanceId);
				text = reloadPeers(targets);
				ctx.ui.notify(text, "info");
			} catch (err: any) {
				text = err?.message ?? String(err);
				ctx.ui.notify(text, "error");
			}
			await ctx.reload();
			return text as any;
		},
	});

	pi.registerCommand("peers", {
		description: "List live pi sessions in every Rex session",
		handler: async (_args, ctx) => {
			try {
				ctx.ui.notify(listing(true).text, "info");
			} catch (err: any) {
				ctx.ui.notify(err?.message ?? String(err), "error");
			}
		},
	});
}
