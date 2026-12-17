$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Push-Location $Root
try {
  docker compose version | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose v2 is required. Install or update Docker Desktop." }
  docker info | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Docker Desktop is not running. Start it and retry." }

  New-Item -ItemType Directory -Force -Path "data", ".secrets", "logs" | Out-Null
  $KeyPath = Join-Path $Root ".secrets\master.key"
  if (-not (Test-Path $KeyPath) -or (Get-Item $KeyPath).Length -eq 0) {
    if (Test-Path (Join-Path $Root "data\credentials.encrypted.json")) {
      throw "Encrypted provider credentials exist but .secrets\master.key is missing. Restore the original key from backup before starting."
    }
    $Bytes = New-Object byte[] 32
    $Generator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $Generator.GetBytes($Bytes) } finally { $Generator.Dispose() }
    [IO.File]::WriteAllText($KeyPath, [BitConverter]::ToString($Bytes).Replace("-", "").ToLowerInvariant() + "`n")
  }
  $Identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  icacls (Join-Path $Root ".secrets") /inheritance:r /grant:r "${Identity}:(OI)(CI)F" | Out-Null
  icacls $KeyPath /inheritance:r /grant:r "${Identity}:F" | Out-Null
  $env:JARVIS_UID = "1000"
  $env:JARVIS_GID = "1000"
  $env:JARVIS_SECRET_KEY_ALLOW_INSECURE_FILE = "1"
  if (-not $env:HOST_PORT) {
    if ($env:PORT) { $env:HOST_PORT = $env:PORT } else { $env:HOST_PORT = "60219" }
  }
  docker compose --project-directory "$Root" -f "$Root/config/docker/compose.yaml" up --build -d
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose failed to start pi-漫剧." }
  Write-Host "pi-漫剧 is starting at http://127.0.0.1:$env:HOST_PORT/"
  Write-Host "Check startup with: docker compose --project-directory . -f config/docker/compose.yaml ps"
} finally {
  Pop-Location
}
