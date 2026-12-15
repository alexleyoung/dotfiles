# Rex

On Windows, copy init.lua to %APPDATA%\rex\init.lua. Run rex config check and rex config reload after copying.

The Ctrl+Space leader followed by c opens a PowerShell tab with a process-scoped RemoteSigned execution policy. Ctrl+Space then t opens a floating PowerShell with the same policy.

To initialize zoxide and refresh the OMP path, merge the managed block in profile.ps1 into the PowerShell profile used by Rex. Windows PowerShell reports its path in $PROFILE. Back up any existing profile before merging.

On macOS or Linux, copy init.lua to the Rex configuration directory and adjust the Windows PowerShell commands for your shell.