import { spawn } from "node:child_process";
import * as os from "node:os";
import { createRex, defaultRexPath } from "../../rex-tools/rex.ts";

const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

export function canTakeOverTab(): boolean {
	return Boolean(process.env.REX_BLOCK && process.env.REX_SESSION);
}

export function resumeCommand(sessionId: string, directory: string): string {
	const dir = directory.trim() ? directory : os.homedir();
	return `cd ${quote(dir)} && pi --session ${quote(sessionId)}`;
}

export async function takeOverTab(input: {
	sessionId: string;
	directory: string;
	rexPath?: string;
}): Promise<{ started: boolean; script?: string }> {
	const rexPath = input.rexPath ?? process.env.REX_PATH ?? defaultRexPath();
	let block: string | undefined;
	try {
		const info = (await createRex({ path: rexPath }).json(["whoami", "--json"])) as { block_id?: string };
		block = info?.block_id || process.env.REX_BLOCK;
	} catch {
		return { started: false };
	}
	if (!block) return { started: false };

	const pid = process.pid;
	const rex = quote(rexPath);
	// Typing only after the pid is gone keeps the command from being eaten by
	// the dying pi's tty reader. The wait is bounded so a shutdown that hangs
	// cannot leave the tab dead with no command typed into it.
	const script = [
		`kill -TERM ${pid}`,
		`i=0; while kill -0 ${pid} 2>/dev/null && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done`,
		`kill -KILL ${pid} 2>/dev/null`,
		"sleep 0.15",
		`${rex} send -b ${quote(block)} -- ${quote(resumeCommand(input.sessionId, input.directory))}`,
		`${rex} send-key -b ${quote(block)} enter`,
	].join("\n");

	if (process.env.PI_SESSION_SEARCH_DRY_RUN === "1") return { started: true, script };

	const child = spawn("sh", ["-c", script], { detached: true, stdio: "ignore" });
	child.unref();
	return { started: true };
}
