-- Loaded only by Rex servers running on Windows.
return {
  shell_command = { "powershell.exe", "-NoLogo", "-NoExit", "-ExecutionPolicy", "RemoteSigned" },
}
