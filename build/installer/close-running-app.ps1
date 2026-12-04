param(
  [Parameter(Mandatory = $true)][string]$InstallDirectory,
  [Parameter(Mandatory = $true)][string]$ExecutableName,
  [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
try {
  # Match the installed executable exactly. A prefix match also includes the
  # installer/elevation helper when it runs inside the installation directory.
  . (Join-Path $PSScriptRoot 'process-policy.ps1')
  $target = [IO.Path]::GetFullPath((Join-Path $InstallDirectory $ExecutableName))
  $filter = "Name = '$($ExecutableName.Replace("'", "''"))'"
  function Get-InstalledProcesses {
    $candidates = @(Get-CimInstance Win32_Process -Filter $filter)
    # A process that just exited can linger briefly in WMI with an empty
    # ExecutablePath. Re-query for a short while instead of failing at once,
    # otherwise an already-closed client is reported as "cannot confirm".
    for ($attempt = 0; $attempt -lt 6 -and @($candidates | Where-Object { !$_.ExecutablePath }).Count; $attempt++) {
      Start-Sleep -Milliseconds 250
      $candidates = @(Get-CimInstance Win32_Process -Filter $filter)
    }
    if (@($candidates | Where-Object { !$_.ExecutablePath }).Count) { throw 'Cannot inspect the running client path.' }
    @($candidates | Where-Object { (Test-NexusInstalledProcess -Process $_ -TargetExecutable $target) -and $_.ProcessId -ne $PID })
  }
  $running = Get-InstalledProcesses
  if ($CheckOnly) { if ($running.Count) { exit 1 }; exit 0 }
  foreach ($process in $running) {
    $native = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue
    if ($native) { $null = $native.CloseMainWindow() }
  }
  $deadline = [datetime]::UtcNow.AddSeconds(2)
  while ((Get-InstalledProcesses).Count -and [datetime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 150 }
  # The installer asks before calling this path. Closing to tray or a renderer
  # beforeunload handler must not leave the installation permanently blocked.
  foreach ($process in (Get-InstalledProcesses)) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop
  }
  $deadline = [datetime]::UtcNow.AddSeconds(5)
  do {
    if (!(Get-InstalledProcesses).Count) { exit 0 }
    Start-Sleep -Milliseconds 200
  } while ([datetime]::UtcNow -lt $deadline)
  exit 1
} catch {
  # Unknown or elevated processes must never be interpreted as safely closed.
  Write-Output 'Unable to confirm that the installed client has exited.'
  exit 2
}
