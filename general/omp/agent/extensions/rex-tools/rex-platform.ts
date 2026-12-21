import path from "node:path";

export function rexBinaryName(platform = process.platform) {
  return platform === "win32" ? "rex.exe" : "rex";
}

export function platformRexCandidates(
  env = process.env,
  home = "",
  platform = process.platform,
) {
  if (platform === "win32") {
    return env.LOCALAPPDATA
      ? [path.win32.join(env.LOCALAPPDATA, "Superlogical", "Rex", "bin", "rex.exe")]
      : [];
  }
  if (platform === "darwin") {
    return [path.posix.join(home, "Library", "Application Support", "com.superlogical.rex",
      "RexServer", "Versions", "Current", "Rex Server.app", "Contents", "MacOS", "rex")];
  }
  return [];
}
