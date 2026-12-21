/**
 * Names a session from its first exchange, so `/resume` is scannable.
 *
 * Without a name the session picker falls back to the first message, which for
 * a long prompt is a wall of text that looks like every other one. A short
 * semantic label is worth one small model call per session -- it happens once,
 * on a cheap model, with a tiny output budget, and never again for that
 * session.
 *
 * Naming waits for the first turn to finish rather than firing on the prompt,
 * because the assistant's reply disambiguates requests that open the same way.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Cheap and fast; this is a labeling task, not a reasoning one. */
const NAMING_PROVIDER = "anthropic";
const NAMING_MODEL = "claude-haiku-4-5";

const MAX_NAME_LENGTH = 48;
const PROMPT_EXCERPT_LIMIT = 1500;
const REPLY_EXCERPT_LIMIT = 500;

const INSTRUCTION = [
	"Write a 2-6 word label naming the task in this coding session, for a session picker.",
	"Name the specific work, not the activity: prefer 'postgres slow-query analysis' over 'debugging an issue'.",
	"No quotes, no trailing period, no leading verb like 'help with'.",
	"Reply with the label only.",
].join(" ");

function firstText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((part: any) => part?.type === "text" && typeof part.text === "string")
		.map((part: any) => part.text)
		.join("\n");
}

/** Models sometimes wrap the label in quotes or add a trailing period despite instructions. */
function cleanLabel(raw: string): string | undefined {
	const firstLine = raw.trim().split("\n")[0] ?? "";
	const unwrapped = firstLine
		.trim()
		.replace(/^["'`]+|["'`]+$/g, "")
		.replace(/\.$/, "")
		.trim();
	if (unwrapped.length === 0) return undefined;
	return unwrapped.length > MAX_NAME_LENGTH ? `${unwrapped.slice(0, MAX_NAME_LENGTH - 1).trimEnd()}…` : unwrapped;
}

export default function (pi: ExtensionAPI) {
	// One attempt per process. A failed or skipped naming is not retried: the
	// session is already usable, and retrying every turn would turn a one-off
	// cost into a recurring one.
	let attempted = false;

	pi.on("agent_end", async (_event, ctx: any) => {
		if (attempted) return;
		attempted = true;

		if (pi.getSessionName()) return;

		const entries = ctx.sessionManager?.getEntries?.() ?? [];
		let prompt = "";
		let reply = "";
		for (const entry of entries) {
			if (entry?.type !== "message") continue;
			const role = entry.message?.role;
			if (role === "user" && !prompt) prompt = firstText(entry.message.content).trim();
			if (role === "assistant" && !reply) reply = firstText(entry.message.content).trim();
			if (prompt && reply) break;
		}
		if (!prompt) return;

		const model = ctx.modelRegistry?.find?.(NAMING_PROVIDER, NAMING_MODEL);
		if (!model) return;

		try {
			const result = await ctx.modelRegistry.complete(
				model,
				{
					systemPrompt: INSTRUCTION,
					messages: [
						{
							role: "user",
							content: [
								{
									type: "text",
									text: `Request:\n${prompt.slice(0, PROMPT_EXCERPT_LIMIT)}\n\nAssistant reply:\n${reply.slice(0, REPLY_EXCERPT_LIMIT)}`,
								},
							],
							timestamp: Date.now(),
						},
					],
				},
				{ maxTokens: 32 },
			);

			const label = cleanLabel(firstText(result?.content));
			if (label) pi.setSessionName(label);
		} catch {
			// Naming is a convenience. A provider hiccup must not surface as a
			// turn failure, and the session stays usable under its first message.
		}
	});
}
