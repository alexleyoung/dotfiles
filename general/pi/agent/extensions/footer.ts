/**
 * Footer and session sidebar, replacing the built-in footer.
 *
 * Footer:
 * 1. cwd (git branch).
 * 2. The slot and model status from modes.ts, the context usage in colour,
 *    then any other extension statuses.
 *
 * /sidebar (ctrl+x b) toggles a panel on the top right with the session name and
 * its ID, context tokens, provider usage and token/cost totals. It doesn't take
 * focus, so typing carries on in the editor while it's open.
 */

import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const MODE_STATUS = "mode";
const USAGE_STATUS = "provider-usage";
const SIDEBAR_WIDTH = 44;
const USAGE_REFRESH_MS = 5 * 60 * 1000;

interface Usage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: { total: number };
}
interface Stats {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	cacheHit?: number;
}
interface UsageWindow {
	label: string;
	resetAt?: number;
}
interface ProviderUsage {
	text: string;
	windows?: UsageWindow[];
}

function formatTokens(count: number): string {
	if (count < 1000) return `${count}`;
	if (count < 10_000) return `${(count / 1000).toFixed(1)}k`;
	if (count < 1_000_000) return `${Math.round(count / 1000)}k`;
	if (count < 10_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
	return `${Math.round(count / 1_000_000)}M`;
}

function formatCwd(cwd: string): string {
	const rel = path.relative(os.homedir(), path.resolve(cwd));
	if (rel === "") return "~";
	return rel.startsWith("..") || path.isAbsolute(rel) ? cwd : `~/${rel}`;
}

function collectStats(ctx: ExtensionContext): Stats {
	const stats: Stats = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
	const add = (u: Usage | undefined) => {
		if (!u) return;
		stats.input += u.input;
		stats.output += u.output;
		stats.cacheRead += u.cacheRead;
		stats.cacheWrite += u.cacheWrite;
		stats.cost += u.cost.total;
	};
	for (const entry of ctx.sessionManager.getEntries()) {
		const e = entry as { type: string; usage?: Usage; message?: { role: string; usage?: Usage } };
		if (e.type === "usage" || e.type === "branch_summary" || e.type === "compaction") add(e.usage);
		else if (e.type === "message" && e.message?.role === "toolResult") add(e.message.usage);
		else if (e.type === "message" && e.message?.role === "assistant" && e.message.usage) {
			const u = e.message.usage;
			add(u);
			const prompt = u.input + u.cacheRead + u.cacheWrite;
			stats.cacheHit = prompt > 0 ? (u.cacheRead / prompt) * 100 : undefined;
		}
	}
	return stats;
}

function contextColor(percent: number): "success" | "warning" | "error" {
	if (percent >= 50) return "error";
	if (percent >= 30) return "warning";
	return "success";
}

function sanitize(text: string): string {
	return text.replace(/[\r\n\t]/g, " ").replace(/ +/g, " ").trim();
}

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function usagePercent(value: unknown): string | undefined {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) return undefined;
	return `${value.toFixed(0)}%`;
}

function codexAccountId(accessToken: string): string | undefined {
	const parts = accessToken.split(".");
	const payload = parts[1];
	if (parts.length !== 3 || !payload || !/^[A-Za-z0-9_-]+$/.test(payload) || payload.length % 4 === 1) return undefined;
	try {
		const json = Buffer.from(payload, "base64url").toString("utf8");
		const claims = record(JSON.parse(json));
		const auth = record(claims?.["https://api.openai.com/auth"]);
		const accountId = auth?.chatgpt_account_id;
		return typeof accountId === "string" && accountId.length > 0 ? accountId : undefined;
	} catch {
		return undefined;
	}
}

function resetEpoch(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value) && value > 0) {
		return value < 1e12 ? value * 1000 : value;
	}
	if (typeof value === "string") {
		const parsed = Date.parse(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return undefined;
}

function formatCountdown(ms: number): string {
	if (ms <= 0) return "now";
	const totalMinutes = Math.floor(ms / 60_000);
	if (totalMinutes < 1) return "<1m";
	const totalHours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	if (totalHours < 24) return minutes === 0 ? `${totalHours}h` : `${totalHours}h ${String(minutes).padStart(2, "0")}m`;
	const days = Math.floor(totalHours / 24);
	const hours = totalHours % 24;
	return hours === 0 ? `${days}d` : `${days}d ${hours}h`;
}

function subscriptionUsage(provider: "anthropic" | "openai", payload: unknown): ProviderUsage {
	const root = record(payload);
	if (!root) return { text: "usage unavailable" };
	if (provider === "anthropic") {
		const fiveHour = usagePercent(record(root.five_hour)?.utilization);
		const sevenDay = usagePercent(record(root.seven_day)?.utilization);
		if (!fiveHour || !sevenDay) return { text: "usage unavailable" };
		const windows: UsageWindow[] = [];
		const fiveHourReset = resetEpoch(record(root.five_hour)?.resets_at);
		if (fiveHourReset !== undefined) windows.push({ label: "5h", resetAt: fiveHourReset });
		const sevenDayReset = resetEpoch(record(root.seven_day)?.resets_at);
		if (sevenDayReset !== undefined) windows.push({ label: "7d", resetAt: sevenDayReset });
		return { text: `5h ${fiveHour} · 7d ${sevenDay}`, windows };
	}
	const rateLimit = record(root.rate_limit);
	const primaryWindow = record(rateLimit?.primary_window);
	const primary = usagePercent(primaryWindow?.used_percent);
	const secondaryWindow = rateLimit?.secondary_window;
	const secondary = secondaryWindow === undefined ? undefined : usagePercent(record(secondaryWindow)?.used_percent);
	if (!primary || (secondaryWindow !== undefined && !secondary)) return { text: "usage unavailable" };
	const openaiReset = (window: Record<string, unknown> | undefined): number | undefined => {
		const reset = resetEpoch(window?.reset_at);
		if (reset !== undefined) return reset;
		const after = window?.reset_after_seconds;
		return typeof after === "number" && Number.isFinite(after) ? Date.now() + after * 1000 : undefined;
	};
	const windows: UsageWindow[] = [];
	const primaryReset = openaiReset(primaryWindow);
	if (primaryReset !== undefined) windows.push({ label: "5h", resetAt: primaryReset });
	const secondaryRecord = record(secondaryWindow);
	const secondaryReset = openaiReset(secondaryRecord);
	if (secondaryReset !== undefined) windows.push({ label: "7d", resetAt: secondaryReset });
	return { text: secondary ? `5h ${primary} · 7d ${secondary}` : `5h ${primary}`, windows };
}

function contextLabel(ctx: ExtensionContext, theme: Theme): string {
	const usage = ctx.getContextUsage();
	const window = formatTokens(usage?.contextWindow ?? ctx.model?.contextWindow ?? 0);
	if (usage?.percent == null) return theme.fg("dim", `?/${window}`);
	return `${theme.fg(contextColor(usage.percent), `${usage.percent.toFixed(1)}%`)}${theme.fg("dim", `/${window}`)}`;
}

export default function (pi: ExtensionAPI) {
	let cacheKey = "";
	let cached: Stats | undefined;
	let closeSidebar: (() => void) | undefined;
	let usageTimer: ReturnType<typeof setInterval> | undefined;
	let usageRequest: AbortController | undefined;
	let usageRequestActive = false;
	let usageGeneration = 0;
	let activeProvider: string | undefined;
	let usagePendingContext: ExtensionContext | undefined;
	const usageCache = new Map<string, { usage: ProviderUsage; fetchedAt: number }>();

	const stats = (ctx: ExtensionContext): Stats => {
		const sm = ctx.sessionManager;
		const key = `${sm.getSessionId()}:${sm.getLeafId()}:${sm.getEntries().length}`;
		if (key !== cacheKey || !cached) {
			cached = collectStats(ctx);
			cacheKey = key;
		}
		return cached;
	};

	const providerUsage = (): string => {
		const provider = activeProvider;
		if (!provider) return "usage unavailable";
		if (provider === "openrouter") return usageCache.get(provider)?.usage.text ?? "credits loading";
		if (provider === "anthropic" || provider === "openai" || provider === "openai-codex") {
			return usageCache.get(provider)?.usage.text ?? "usage unavailable";
		}
		return "usage unavailable";
	};

	const providerWindows = (): UsageWindow[] => {
		const provider = activeProvider;
		return provider ? usageCache.get(provider)?.usage.windows ?? [] : [];
	};

	const refreshProviderUsage = (ctx: ExtensionContext, force = false): void => {
		const provider = activeProvider;
		const generation = ++usageGeneration;
		if (!provider) {
			ctx.ui.setStatus(USAGE_STATUS, "usage unavailable");
			return;
		}
		if (provider !== "openrouter" && provider !== "anthropic" && provider !== "openai" && provider !== "openai-codex") {
			ctx.ui.setStatus(USAGE_STATUS, "usage unavailable");
			return;
		}

		const cachedUsage = usageCache.get(provider);
		if (cachedUsage) ctx.ui.setStatus(USAGE_STATUS, cachedUsage.usage.text);
		else ctx.ui.setStatus(USAGE_STATUS, provider === "openrouter" ? "credits loading" : "usage unavailable");
		if (cachedUsage && !force && Date.now() - cachedUsage.fetchedAt < USAGE_REFRESH_MS) return;
		if (usageRequestActive) {
			usagePendingContext = ctx;
			usageRequest?.abort();
			return;
		}

		usageRequestActive = true;
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 15_000);
		usageRequest = controller;
		void (async () => {
			let usage: ProviderUsage = { text: provider === "openrouter" ? "credits unavailable" : "usage unavailable" };
			try {
				const resolved = (await ctx.modelRegistry.getProviderAuth(provider)) as unknown as {
					auth?: { apiKey?: string; headers?: Record<string, string> };
					source?: string;
				} | undefined;
				const auth = resolved?.auth;
				if (!auth?.apiKey) throw new Error("Missing provider auth");
				if (provider === "openrouter") {
					const response = await fetch("https://openrouter.ai/api/v1/credits", {
						headers: { Authorization: `Bearer ${auth.apiKey}` },
						signal: controller.signal,
					});
					if (!response.ok) throw new Error("Credits request failed");
					const payload: unknown = await response.json();
					const data = record(record(payload)?.data);
					const totalCredits = data?.total_credits;
					const totalUsage = data?.total_usage;
					if (typeof totalCredits !== "number" || !Number.isFinite(totalCredits) ||
						typeof totalUsage !== "number" || !Number.isFinite(totalUsage)) throw new Error("Invalid credits response");
					usage = { text: `$${Math.max(0, totalCredits - totalUsage).toFixed(2)} credits left` };
				} else {
					if (resolved?.source !== "OAuth") throw new Error("Missing OAuth auth");
					const isAnthropic = provider === "anthropic";
					const url = isAnthropic
						? "https://api.anthropic.com/api/oauth/usage"
						: "https://chatgpt.com/backend-api/wham/usage";
					const headers: Record<string, string> = { Authorization: `Bearer ${auth.apiKey}` };
					if (isAnthropic) headers["anthropic-beta"] = "oauth-2025-04-20";
					else {
						let accountId = Object.entries(auth.headers ?? {}).find(([key]) => key.toLowerCase() === "chatgpt-account-id")?.[1];
						if (!accountId && provider === "openai-codex") accountId = codexAccountId(auth.apiKey);
						if (provider === "openai-codex" && !accountId) throw new Error("Missing Codex account ID");
						if (accountId) headers["chatgpt-account-id"] = accountId;
					}
					const response = await fetch(url, { headers, signal: controller.signal });
					if (!response.ok) throw new Error("Subscription usage request failed");
					usage = subscriptionUsage(isAnthropic ? "anthropic" : "openai", await response.json());
				}
			} catch {
				usage = { text: provider === "openrouter" ? "credits unavailable" : "usage unavailable" };
			}
			if (generation === usageGeneration && activeProvider === provider) {
				usageCache.set(provider, { usage, fetchedAt: Date.now() });
				ctx.ui.setStatus(USAGE_STATUS, usage.text);
			}
		})().finally(() => {
			clearTimeout(timeout);
			usageRequestActive = false;
			usageRequest = undefined;
			const pending = usagePendingContext;
			usagePendingContext = undefined;
			if (pending) refreshProviderUsage(pending, true);
		});
	};

	const sidebarLines = (ctx: ExtensionContext, theme: Theme): string[] => {
		const s = stats(ctx);
		const usage = ctx.getContextUsage();
		const autoCompact = pi.getSettings().compaction?.enabled !== false;
		const heading = (text: string) => ` ${theme.bold(theme.fg("accent", text))}`;
		const row = (label: string, value: string) => ` ${theme.fg("dim", label.padEnd(12))} ${value}`;
		const window = usage?.contextWindow ?? ctx.model?.contextWindow ?? 0;
		const lines = [
			heading("Session"),
			` ${ctx.sessionManager.getSessionName() ?? theme.fg("dim", "(unnamed)")}`,
			` ${theme.fg("dim", ctx.sessionManager.getSessionId())}`,
			"",
		];
		lines.push(heading("Context"));
		lines.push(
			row(
				"used",
				usage?.tokens == null
					? "unknown until next reply"
					: `${usage.tokens.toLocaleString()} (${contextLabel(ctx, theme)})`,
			),
		);
		lines.push(row("window", formatTokens(window)));
		lines.push(row("auto-compact", autoCompact ? "on" : "off"), "");
		lines.push(heading("Usage"));
		lines.push(row(activeProvider ?? "provider", providerUsage()));
		for (const w of providerWindows()) {
			lines.push(row(`${w.label} resets in`, formatCountdown(w.resetAt! - Date.now())));
		}
		lines.push("");
		lines.push(heading("Session totals"));
		lines.push(row("input", formatTokens(s.input)));
		lines.push(row("output", formatTokens(s.output)));
		lines.push(row("cache read", formatTokens(s.cacheRead)));
		lines.push(row("cache write", formatTokens(s.cacheWrite)));
		if (s.cacheHit !== undefined) lines.push(row("cache hit", `${s.cacheHit.toFixed(1)}% (last request)`));
		lines.push(row("cost", `$${s.cost.toFixed(3)}`));
		return lines;
	};

	const box = (theme: Theme, lines: string[], width: number): string[] => {
		const inner = Math.max(1, width - 2);
		const title = " Session ";
		const left = Math.floor((inner - title.length) / 2);
		return [
			theme.fg("border", `╭${"─".repeat(left)}`) +
				theme.fg("accent", title) +
				theme.fg("border", `${"─".repeat(Math.max(0, inner - left - title.length))}╮`),
			...lines.map(
				(line) => theme.fg("border", "│") + truncateToWidth(line, inner, "…", true) + theme.fg("border", "│"),
			),
			theme.fg("border", `╰${"─".repeat(inner)}╯`),
		];
	};

	pi.registerCommand("sidebar", {
		description: "Toggle the session sidebar (context, usage, token and cost totals)",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") return;
			if (closeSidebar) {
				closeSidebar();
				return;
			}
			// Not awaited: the input loop awaits command handlers, so an open
			// sidebar would freeze the session.
			let finish: (() => void) | undefined;
			let tick: ReturnType<typeof setInterval> | undefined;
			closeSidebar = () => {
				if (tick) clearInterval(tick);
				tick = undefined;
				finish?.();
				closeSidebar = undefined;
			};
			void ctx.ui.custom<void>(
				(tui, theme, _keybindings, done) => {
					finish = done;
					tick = setInterval(() => tui.requestRender(), 30_000);
					return {
						render: (width: number) => box(theme, sidebarLines(ctx, theme), width),
						invalidate() {},
					};
				},
				{
					overlay: true,
					overlayOptions: { anchor: "top-right", width: SIDEBAR_WIDTH, margin: { top: 1, right: 1 }, nonCapturing: true },
				},
			).catch(() => {
				if (tick) clearInterval(tick);
				tick = undefined;
				closeSidebar = undefined;
			});
		},
	});

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		closeSidebar?.();
		activeProvider = ctx.model?.provider;
		refreshProviderUsage(ctx, true);
		if (usageTimer) clearInterval(usageTimer);
		usageTimer = setInterval(() => refreshProviderUsage(ctx, true), USAGE_REFRESH_MS);

		ctx.ui.setFooter((tui, theme, footerData) => {
			const unsubscribe = footerData.onBranchChange(() => tui.requestRender());
			return {
				dispose: unsubscribe,
				invalidate() {},
				render(width: number): string[] {
					const branch = footerData.getGitBranch();
					const cwd = `${formatCwd(ctx.sessionManager.getCwd())}${branch ? ` (${branch})` : ""}`;

					const statuses = footerData.getExtensionStatuses();
					const mode = statuses.get(MODE_STATUS);
					const others = [...statuses.entries()]
						.filter(([key]) => key !== MODE_STATUS && key !== USAGE_STATUS)
						.sort(([a], [b]) => a.localeCompare(b))
						.map(([, text]) => sanitize(text));
					const sep = theme.fg("dim", " · ");
					const statusLine = [mode ? sanitize(mode) : undefined, contextLabel(ctx, theme)]
						.filter((part): part is string => part !== undefined)
						.join(sep);

					return [
						truncateToWidth(theme.fg("dim", cwd), width, theme.fg("dim", "…")),
						truncateToWidth([statusLine, ...others].join("  "), width, theme.fg("dim", "…")),
					];
				},
			};
		});
	});

	pi.on("model_select", (_event, ctx) => {
		activeProvider = ctx.model?.provider;
		if (ctx.mode === "tui") refreshProviderUsage(ctx, true);
	});

	pi.on("session_shutdown", () => {
		if (usageTimer) clearInterval(usageTimer);
		usageTimer = undefined;
		usageRequest?.abort();
		usageGeneration++;
		activeProvider = undefined;
		usagePendingContext = undefined;
	});
}
