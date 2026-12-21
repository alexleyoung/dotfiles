/**
 * Stores the session's plan as a Markdown document next to the transcript and
 * opens it with `/plan`.
 *
 * The plan is a sidecar file rather than a session entry so the user can edit
 * it in their own editor and the agent re-reads their changes; entries are
 * append-only and live inside the transcript. Subagents have no transcript, so
 * the parent exports `PI_PLAN_FILE` and they write to the parent's plan.
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const ENV_VAR = "PI_PLAN_FILE";
const USAGE = "/plan | /plan path | /plan peek";

export function resolvePlanPath(sessionFile: string | undefined, env: NodeJS.ProcessEnv = process.env): string | undefined {
	if (sessionFile) return `${sessionFile.replace(/\.jsonl$/, "")}.plan.md`;
	return env[ENV_VAR] || undefined;
}

function readPlan(file: string): string {
	try {
		return fs.readFileSync(file, "utf8");
	} catch {
		return "";
	}
}

function editorCandidates(): string[][] {
	const configured = (process.env.VISUAL || process.env.EDITOR || "").trim();
	const editors = configured ? [configured.split(/\s+/)] : [["nvim"], ["vim"], ["vi"]];
	return [...editors, (process.env.PAGER || "less").trim().split(/\s+/)];
}

interface LaunchResult {
	status: number | null;
	launched: boolean;
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (_e, ctx) => {
		const file = ctx.sessionManager.getSessionFile();
		if (file) process.env[ENV_VAR] = resolvePlanPath(file);
	});

	pi.registerTool({
		name: "write_plan",
		label: "Write Plan",
		description:
			"Write or replace this session's plan document. The user reads and edits it with /plan.",
		promptSnippet: "Save the plan as a Markdown document the user can open with /plan",
		promptGuidelines: [
			"Use write_plan whenever the user asks you to plan, before starting implementation, so the plan is saved as a document the user can review and edit with /plan.",
		],
		parameters: Type.Object({
			markdown: Type.String({ description: "The plan, in Markdown." }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const file = resolvePlanPath(ctx.sessionManager.getSessionFile());
			if (!file) {
				return {
					content: [
						{
							type: "text",
							text: "This session is ephemeral, so the plan could not be saved. Include the plan in your reply instead.",
						},
					],
					details: { path: undefined, bytes: 0 },
				};
			}
			const body = params.markdown.endsWith("\n") ? params.markdown : `${params.markdown}\n`;
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, body);
			return {
				content: [{ type: "text", text: `Plan written to ${file}. The user can open or edit it with /plan.` }],
				details: { path: file, bytes: Buffer.byteLength(body) },
			};
		},
	});

	pi.registerCommand("plan", {
		description: "Open this session's plan in your editor (path | peek)",
		handler: async (args, ctx) => {
			const sub = args.trim();
			if (sub !== "" && sub !== "path" && sub !== "peek") return ctx.ui.notify(`Usage: ${USAGE}`, "info");

			const file = resolvePlanPath(ctx.sessionManager.getSessionFile());
			if (!file) return ctx.ui.notify("This session is ephemeral, so it has no plan file.", "warn");
			const abs = path.resolve(file);
			if (sub === "path" || ctx.mode !== "tui") return ctx.ui.notify(abs, "info");
			if (!fs.existsSync(abs)) {
				return ctx.ui.notify("No plan yet. Ask the agent to plan and it will write one.", "info");
			}

			const candidates =
				sub === "peek" ? [(process.env.PAGER || "less").trim().split(/\s+/)] : editorCandidates();
			const before = readPlan(abs);

			const result = await ctx.ui.custom<LaunchResult>((tui, _theme, _kb, done) => {
				tui.stop();
				process.stdout.write("\x1b[2J\x1b[H");
				let outcome: LaunchResult = { status: null, launched: false };
				try {
					for (const [cmd, ...cmdArgs] of candidates) {
						const r = spawnSync(cmd, [...cmdArgs, abs], { stdio: "inherit", env: process.env });
						if ((r.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") continue;
						outcome = { status: r.status ?? null, launched: true };
						break;
					}
				} finally {
					// The TUI must be restarted even if the editor failed to spawn,
					// or the terminal is left with pi's UI torn down.
					tui.start();
					tui.requestRender(true);
				}
				done(outcome);
				return { render: () => [], invalidate() {} };
			});

			if (!result.launched) return ctx.ui.notify(`No editor or pager found. Plan is at ${abs}`, "warn");
			if (result.status !== 0) {
				const how = result.status === null ? "was killed" : `exited with code ${result.status}`;
				ctx.ui.notify(`Plan editor ${how}`, "warn");
			}
			if (sub === "peek") return;

			const after = readPlan(abs);
			if (after.trim() === "") ctx.ui.notify("Plan is now empty", "warn");
			else if (after !== before) ctx.ui.notify("Plan updated", "info");
		},
	});
}
