function Test-NexusInstalledProcess {
  param([Parameter(Mandatory = $true)]$Process, [Parameter(Mandatory = $true)][string]$TargetExecutable)
  if (!$Process.ExecutablePath) { return $false }
  return [string]::Equals($Process.ExecutablePath, $TargetExecutable, [StringComparison]::OrdinalIgnoreCase)
}
