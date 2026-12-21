/**
 * Rex session and tab control, ported from the opencode rex-tools plugin.
 *
 * A Rex *session* holds tabs; a tab (a "window" in Rex's own vocabulary) holds
 * terminal blocks. These tools create and list both. `rex.ts` is the opencode
 * plugin's runner, carried over unchanged -- it only shells out to the `rex`
 * binary, so none of it was opencode-specific.
 *
 * Two things did not carry over:
 *
 *   - opencode gated these tools to an agent allowlist. Pi expresses the same
 *     thing with each agent's `tools:` frontmatter, so the gate is gone.
 *   - opencode routed `command` through `ctx.permission.assert({action:
 *     "shell"})`. Pi has no equivalent assert, so the confirmation is explicit
 *     here: a command is confirmed through the UI, and blocked outright when
 *     there is no UI to ask. Starting a process in a new terminal is still
 *     running a command, and it should not become unprompted just because it
 *     happens in another pane.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { claimSpawn } from "../peers.ts";
import { createRex, DEFAULT_TIMEOUT_MS, defaultRexPath } from "./rex.ts";

const SESSION_ID_RE = /^session:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SESSION_DESC =
	"Rex session ID like session:0190a000-0000-7000-8000-00000000a001 (from rex_session_list). Defaults to the session this process is in.";
const CWD_DESC = "Working directory for the new terminal (default: the current session's directory)";
const COMMAND_DESC = "Single-line command to run in the new terminal (you will be asked to confirm it)";
const FOCUS_DESC = "Make the new tab active in the Rex app (default false; creates in the background)";

const quote = (value: unknown) => JSON.stringify(value);

// The peer extension lives in the parent directory; a pane that starts pi joins
// this session's family, so record the parent for the child to adopt.
const PI_COMMAND = /^\s*(?:\S*\/)?pi(?:\s|$)/;

function noteSpawn(command: string | undefined, blockIds: string[]): void {
	if (!command || !PI_COMMAND.test(command)) return;
	for (const blockId of blockIds) {
		try {
			claimSpawn(blockId);
		} catch {}
	}
}
const listOut = (items: string[]) => items.map((item, i) => `${i + 1}. ${item}`).join(", ");

function text(value: unknown, name: string): string {
	if (typeof value !== "string" || value.trim() === "") throw new Error(`${name} must be a non-empty string`);
	return value;
}

const optText = (value: unknown, name: string) => (value === undefined ? undefined : text(value, name));

function commandArg(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	const command = text(value, "command");
	if (/[\r\n]/.test(command)) throw new Error("command must be a single line");
	return command;
}


function sessionIdArg(value: unknown): string {
	if (typeof value !== "string" || !SESSION_ID_RE.test(value)) {
		throw new Error(
			`session must be a Rex session ID like session:0190a000-0000-7000-8000-00000000a001 (got ${JSON.stringify(value)}); use rex_session_list to find one`,
		);
	}
	return value;
}

export default function (pi: ExtensionAPI) {
	const rexPath = process.env.REX_PATH || defaultRexPath();
	const rex = createRex({ path: rexPath, timeoutMs: DEFAULT_TIMEOUT_MS });

	// Typed into the tab's own login shell rather than passed as the pane's
	// process: the Rex server runs outside any login shell, so a pane command
	// misses the user's rc exports (API tokens, PATH), and
	// the tab would close when the command exits. The pty buffers the input
	// until the shell is ready to read it.
	async function typeCommand(command: string | undefined, blockIds: string[]): Promise<void> {
		if (!command || blockIds.length === 0) return;
		await rex.run(["send", "-b", blockIds[0], "--", `${command}\r`]);
	}

	/** Mirrors opencode's shell permission check for commands launched into a terminal. */
	async function confirmCommand(command: string, what: string, ctx: any): Promise<void> {
		if (!ctx.hasUI) {
			throw new Error(
				`refusing to run ${quote(command)} in a new Rex terminal: no UI available to confirm it. ` +
					`Create the tab without a command and run it yourself, or re-run interactively.`,
			);
		}
		const choice = await ctx.ui.select(`Run this command in a new Rex terminal (${what})?\n\n  ${command}\n`, [
			"Yes",
			"No",
		]);
		if (choice !== "Yes") throw new Error(`cancelled: ${quote(command)} was not run`);
	}

	async function defaultSession(): Promise<string> {
		const info = (await rex.json(["whoami", "--json"])) as { session_id?: string };
		if (typeof info?.session_id === "string" && SESSION_ID_RE.test(info.session_id)) return info.session_id;
		throw new Error(
			"no session given and Rex reports no default session for this process (REX_SESSION is unset); " +
				"pass a session from rex_session_list",
		);
	}

	pi.registerTool({
		name: "rex_session_list",
		label: "Rex sessions",
		description:
			"List Rex sessions with their labels, marking the session this process defaults to (REX_SESSION). Read-only. Use it before rex_session_create or rex_tab_create when you need an ID.",
		parameters: Type.Object({}),
		async execute() {
			const list = (await rex.json(["ls", "--json"])) as { sessions?: any[] };
			const info = (await rex.json(["whoami", "--json"]).catch(() => null)) as { session_id?: string } | null;
			const defaultId = typeof info?.session_id === "string" ? info.session_id : null;
			const sessions = (list?.sessions ?? []).map((s: any) => ({
				session_id: s.session_id,
				label: s.label ?? null,
				default: s.session_id === defaultId,
			}));
			const content = sessions.length
				? `${sessions.length} Rex session${sessions.length === 1 ? "" : "s"}: ${listOut(
						sessions.map((s) => `${quote(s.label ?? "?")} [${s.session_id}]${s.default ? " (default)" : ""}`),
					)}`
				: "no Rex sessions";
			return { content: [{ type: "text", text: content }], details: { default_session_id: defaultId, sessions } };
		},
	});

	pi.registerTool({
		name: "rex_tab_list",
		label: "Rex tabs",
		description:
			"List the tabs (Rex windows) in a session: IDs, labels, order, which one is active, its focused block and block count. Read-only.",
		parameters: Type.Object({
			session: Type.Optional(Type.String({ description: SESSION_DESC })),
		}),
		async execute(_toolCallId, params: any) {
			const sessionId = params.session === undefined ? await defaultSession() : sessionIdArg(params.session);
			const view = (await rex.json(["window", "ls", "-s", sessionId, "--json"])) as any;
			const tabs = (view?.windows ?? []).map((w: any, i: number) => ({
				tab_id: w.window_id,
				position: i + 1,
				label: w.label ?? null,
				active: w.window_id === view.active_window_id,
				focused_block_id: w.focused_block_id ?? null,
				block_count: (w.layers ?? []).reduce((n: number, layer: any) => n + (layer.blocks?.length ?? 0), 0),
			}));
			const content = tabs.length
				? `session ${quote(view.label ?? "?")} [${sessionId}] has ${tabs.length} tab${tabs.length === 1 ? "" : "s"}: ${listOut(
						tabs.map((t: any) => `${quote(t.label ?? "?")} [${t.tab_id}]${t.active ? "*" : ""}`),
					)}`
				: `session ${quote(view?.label ?? "?")} [${sessionId}] has no tabs`;
			return {
				content: [{ type: "text", text: content }],
				details: {
					session_id: view?.session_id ?? sessionId,
					label: view?.label ?? null,
					active_tab_id: view?.active_window_id ?? null,
					tabs,
				},
			};
		},
	});

	pi.registerTool({
		name: "rex_session_create",
		label: "Create Rex session",
		description:
			"Create a Rex session with one tab and return its IDs. Rex does not display a new session in the app by itself; the user opens it. Pass command to start something in the first tab. Create only what the user asked for.",
		parameters: Type.Object({
			label: Type.String({ description: "Label to show in Rex" }),
			window: Type.Optional(Type.String({ description: "Label for the session's first tab" })),
			cwd: Type.Optional(Type.String({ description: CWD_DESC })),
			command: Type.Optional(Type.String({ description: COMMAND_DESC })),
		}),
		async execute(_toolCallId, params: any, _signal, _onUpdate, ctx: any) {
			const label = text(params.label, "label");
			const window = optText(params.window, "window");
			const command = commandArg(params.command);
			const cwd = optText(params.cwd, "cwd") ?? ctx.cwd;

			if (command) await confirmCommand(command, "new session", ctx);

			const args = ["new", label, "--json"];
			if (cwd) args.push("-c", cwd);
			if (window) args.push("--window", window);
			const created = (await rex.json(args)) as any;

			const first = created?.initial_windows?.[0] ?? {};
			const details = {
				session_id: created.session_id,
				label,
				window_id: first.window_id ?? null,
				window_label: window ?? null,
				block_ids: first.block_ids ?? [],
				cwd: cwd ?? null,
			};
			const where = cwd ? ` in ${cwd}` : "";
			const content =
				`created Rex session ${quote(label)} [${details.session_id}]${where}` +
				(details.window_id ? ` with tab [${details.window_id}]` : "") +
				(details.block_ids.length ? ` (block ${details.block_ids.join(", ")})` : "") +
				(command ? `; running ${quote(command)}` : "");
			noteSpawn(command, details.block_ids);
			await typeCommand(command, details.block_ids);
			return { content: [{ type: "text", text: content }], details };
		},
	});

	pi.registerTool({
		name: "rex_tab_create",
		label: "Create Rex tab",
		description:
			"Create a tab (Rex window) in a session and return its IDs. Defaults to the session this process is in and the current directory. Pass command to run something in the new tab. Nothing moves the Rex app's focus unless focus is true.",
		parameters: Type.Object({
			session: Type.Optional(Type.String({ description: SESSION_DESC })),
			label: Type.Optional(Type.String({ description: "Label to show in Rex" })),
			cwd: Type.Optional(Type.String({ description: CWD_DESC })),
			command: Type.Optional(Type.String({ description: COMMAND_DESC })),
			focus: Type.Optional(Type.Boolean({ description: FOCUS_DESC })),
		}),
		async execute(_toolCallId, params: any, _signal, _onUpdate, ctx: any) {
			const sessionId = params.session === undefined ? await defaultSession() : sessionIdArg(params.session);
			const label = optText(params.label, "label");
			const command = commandArg(params.command);
			const focus = params.focus === true;
			const cwd = optText(params.cwd, "cwd") ?? ctx.cwd;

			if (command) await confirmCommand(command, "new tab", ctx);

			const args = ["window", "new", "-s", sessionId, "--json", `--focus=${focus}`];
			if (cwd) args.push("-c", cwd);
			if (label) args.push(label);
			const created = (await rex.json(args)) as any;

			const details = {
				tab_id: created.window_id,
				session_id: sessionId,
				label: label ?? null,
				block_ids: created.block_ids ?? [],
				cwd: cwd ?? null,
			};
			const where = cwd ? ` in ${cwd}` : "";
			const content =
				`created ${focus ? "" : "background "}tab${label ? ` ${quote(label)}` : ""} [${details.tab_id}] in session [${sessionId}]${where}` +
				(details.block_ids.length ? ` (block ${details.block_ids.join(", ")})` : "") +
				(command ? `; running ${quote(command)}` : "");
			noteSpawn(command, details.block_ids);
			await typeCommand(command, details.block_ids);
			return { content: [{ type: "text", text: content }], details };
		},
	});
}
