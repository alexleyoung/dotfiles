# Rex

Copy init.lua to the Rex configuration directory. On Windows also copy
windows/rex/platform.lua beside it. The master loads that file only on Windows.
On macOS and Linux the default terminal shell is used.

Run rex config check and rex config reload after copying.

On Windows, Ctrl+Space then c opens a PowerShell tab with a process-scoped
RemoteSigned policy. Ctrl+Space then t opens a floating PowerShell.
To initialize zoxide and refresh the OMP path, merge the managed block in
windows/powershell/profile.ps1 into the profile reported by $PROFILE.
Back up any existing profile before merging.
