import crypto from "node:crypto";
import path from "node:path";
import { redact } from "./redact.js";

const MAX_USER_MESSAGES = 40;
const FIRST_USER_COUNT = 3;
const TAIL_BIAS = 0.4;
const FIRST_USER_CHARS = 2000;
const REST_USER_CHARS = 400;
const ASSISTANT_TURN_CHARS = 600;
const LAST_ASSISTANT_TURNS = 10;
const MAX_TOTAL_RAW_CHARS = 24000;

const TICKET_RE = /\b[A-Z][A-Z0-9]+-\d+\b/g;
const PR_URL_RE = /https?:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+/g;
const GH_REPO_URL_RE = /(?:https?:\/\/|git@|(?<![/A-Za-z0-9_.-]))github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/g;
const TEXT_PATH_RE = /(?:^|[\s"'`([<])((?:\/|\.\/|\.\.\/|~\/|[A-Za-z0-9_-]+\/)[A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,10})\b/g;

export function finalAssistantText(msg) {
  if (!msg || typeof msg !== "object") return "";
  if (Array.isArray(msg.content)) {
    for (let i = msg.content.length - 1; i >= 0; i--) {
      const part = msg.content[i];
      if (part && part.type === "text" && typeof part.text === "string" && part.text.trim()) {
        return part.text.trim();
      }
    }
    return "";
  }
  if (typeof msg.text === "string" && msg.text.trim()) {
    return msg.text.trim();
  }
  return "";
}

function cleanFilePath(raw, directory) {
  if (!raw || typeof raw !== "string") return "";
  let p = raw.trim().replace(/^file:\/\//, "");
  if (!p || p.startsWith("http://") || p.startsWith("https://")) return "";
  if (directory && p.startsWith(directory + "/")) {
    p = p.slice(directory.length + 1);
  }
  return p;
}

function collectToolFilesAndText(assistantMessages, directory) {
  const files = [];
  const toolTextSamples = [];

  for (const msg of assistantMessages) {
    if (!msg || typeof msg !== "object") continue;
    if (Array.isArray(msg.snapshot?.files)) {
      for (const f of msg.snapshot.files) {
        const cleaned = cleanFilePath(f, directory);
        if (cleaned) files.push(cleaned);
      }
    }
    if (!Array.isArray(msg.content)) continue;
    for (const part of msg.content) {
      if (!part || part.type !== "tool") continue;
      const input = part.state?.input ?? part.input;
      if (!input || typeof input !== "object") continue;

      for (const key of ["path", "filePath", "file"]) {
        if (typeof input[key] === "string") {
          const cleaned = cleanFilePath(input[key], directory);
          if (cleaned) files.push(cleaned);
        }
      }
      if (typeof input.files === "string") {
        for (const f of input.files.split(",")) {
          const cleaned = cleanFilePath(f.split("=").pop(), directory);
          if (cleaned) files.push(cleaned);
        }
      } else if (Array.isArray(input.files)) {
        for (const f of input.files) {
          const cleaned = cleanFilePath(typeof f === "string" ? f : f?.path, directory);
          if (cleaned) files.push(cleaned);
        }
      }
      if (typeof input.command === "string") {
        toolTextSamples.push(input.command.slice(0, 500));
      }
    }
  }

  return { files, toolText: toolTextSamples.join("\n") };
}

function dedupe(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

export function buildDoc({ session = {}, userMessages = [], assistantMessages = [] } = {}) {
  const uMsgs = Array.isArray(userMessages) ? userMessages : [];
  const aMsgs = Array.isArray(assistantMessages) ? assistantMessages : [];

  const rawTitle = String(session?.title ?? "");
  const directory = String(session?.location?.directory ?? session?.directory ?? "");
  const agent = String(session?.agent ?? "");
  const isChild = Boolean(session?.parentID || session?.parentId);

  const userSlices = [];
  const cappedUsers =
    uMsgs.length > MAX_USER_MESSAGES
      ? [...uMsgs.slice(0, FIRST_USER_COUNT), ...uMsgs.slice(-(MAX_USER_MESSAGES - FIRST_USER_COUNT))]
      : uMsgs;
  for (let i = 0; i < cappedUsers.length; i++) {
    const m = cappedUsers[i];
    const text = typeof m === "string" ? m : String(m?.text ?? m?.summary ?? "");
    const trimmed = text.trim();
    if (!trimmed) continue;
    const limit = i < FIRST_USER_COUNT ? FIRST_USER_CHARS : REST_USER_CHARS;
    userSlices.push(trimmed.slice(0, limit));
  }

  const turnsWithText = [];
  for (const m of aMsgs) {
    const finalPart = finalAssistantText(m);
    if (finalPart) {
      turnsWithText.push(finalPart.slice(0, ASSISTANT_TURN_CHARS));
    }
  }

  let selectedAssistantTurns = [];
  if (turnsWithText.length <= 1 + LAST_ASSISTANT_TURNS) {
    selectedAssistantTurns = turnsWithText;
  } else {
    selectedAssistantTurns = [
      turnsWithText[0],
      ...turnsWithText.slice(-LAST_ASSISTANT_TURNS),
    ];
  }

  let rawUserText = userSlices.join("\n\n");
  let rawAssistantText = selectedAssistantTurns.join("\n\n");

  if (rawUserText.length + rawAssistantText.length > MAX_TOTAL_RAW_CHARS) {
    const assistantBudget = Math.min(rawAssistantText.length, Math.floor(MAX_TOTAL_RAW_CHARS * 0.35));
    rawAssistantText = rawAssistantText.slice(0, assistantBudget);
    const userBudget = Math.max(0, MAX_TOTAL_RAW_CHARS - rawAssistantText.length);
    if (rawUserText.length > userBudget) {
      const head = Math.floor(userBudget * TAIL_BIAS);
      rawUserText = rawUserText.slice(0, head) + rawUserText.slice(rawUserText.length - (userBudget - head));
    }
  }

  const { files: toolFiles, toolText } = collectToolFilesAndText(aMsgs, directory);
  const combinedSource = [rawTitle, directory, rawUserText, rawAssistantText, toolText].join("\n");

  const tickets = dedupe(combinedSource.match(TICKET_RE) || []);
  const prUrls = dedupe(combinedSource.match(PR_URL_RE) || []);

  const reposList = [];
  let repoMatch;
  GH_REPO_URL_RE.lastIndex = 0;
  while ((repoMatch = GH_REPO_URL_RE.exec(combinedSource)) !== null) {
    const org = repoMatch[1];
    const repo = repoMatch[2].replace(/\.git$/, "");
    if (org && repo && repo !== "api" && repo !== "orgs" && repo !== "users") {
      reposList.push(`${org}/${repo}`);
    }
  }
  if (directory) {
    const base = path.basename(directory.replace(/\/+$/, ""));
    if (base) reposList.push(base);
  }
  const repos = dedupe(reposList);

  const textFiles = [];
  let pathMatch;
  TEXT_PATH_RE.lastIndex = 0;
  const textCorpus = `${rawUserText}\n${rawAssistantText}`;
  while ((pathMatch = TEXT_PATH_RE.exec(textCorpus)) !== null) {
    const cleaned = cleanFilePath(pathMatch[1], directory);
    if (cleaned) textFiles.push(cleaned);
  }
  const files = dedupe([...toolFiles, ...textFiles]);

  const lastUserId = uMsgs.length ? (uMsgs[uMsgs.length - 1]?.id ?? "") : "";
  const lastAsstId = aMsgs.length ? (aMsgs[aMsgs.length - 1]?.id ?? "") : "";
  const lastMsgId = lastAsstId || lastUserId || "";
  const updatedTime = session?.time?.updated ?? session?.updated ?? 0;
  const fpSource = `${updatedTime}:${uMsgs.length}:${aMsgs.length}:${lastMsgId}`;
  const fingerprint = crypto.createHash("sha1").update(fpSource).digest("hex");

  return {
    title: redact(rawTitle),
    directory,
    agent,
    isChild,
    userText: redact(rawUserText),
    assistantText: redact(rawAssistantText),
    tickets,
    prUrls,
    repos,
    files,
    fingerprint,
  };
}
