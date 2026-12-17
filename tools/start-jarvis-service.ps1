param(
  [Parameter(Mandatory = $true)]
  [string] $Name,

  [Parameter(Mandatory = $true)]
  [string] $WorkingDirectory,

  [Parameter(Mandatory = $true)]
  [string] $Executable,

  [string] $Arguments = "",

  [Parameter(Mandatory = $true)]
  [string] $OutLog,

  [Parameter(Mandatory = $true)]
  [string] $ErrLog,

  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]] $EnvEntries = @()
)

$ErrorActionPreference = "Stop"

$machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$processPath = [Environment]::GetEnvironmentVariable("Path", "Process")
$mergedPath = @($processPath, $machinePath, $userPath) |
  Where-Object { -not [string]::IsNullOrWhiteSpace($_) } |
  Select-Object -Unique
[Environment]::SetEnvironmentVariable("PATH", $null, "Process")
[Environment]::SetEnvironmentVariable("Path", ($mergedPath -join ";"), "Process")

foreach ($entry in $EnvEntries) {
  if ([string]::IsNullOrWhiteSpace($entry)) {
    continue
  }

  $separator = $entry.IndexOf("=")
  if ($separator -le 0) {
    continue
  }

  $key = $entry.Substring(0, $separator)
  $value = $entry.Substring($separator + 1)
  [Environment]::SetEnvironmentVariable($key, $value, "Process")
}

$argumentList = @()
if (-not [string]::IsNullOrWhiteSpace($Arguments)) {
  $argumentList = $Arguments -split " "
}

$process = Start-Process `
  -FilePath $Executable `
  -ArgumentList $argumentList `
  -WorkingDirectory $WorkingDirectory `
  -WindowStyle Hidden `
  -RedirectStandardOutput $OutLog `
  -RedirectStandardError $ErrLog `
  -PassThru

Write-Host ("Started {0}. ProcessId={1}" -f $Name, $process.Id)
