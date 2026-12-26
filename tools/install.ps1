$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Push-Location $Root
try {
  docker compose version | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose v2 is required. Install or update Docker Desktop." }
  docker info | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Docker Desktop is not running. Start it and retry." }

  New-Item -ItemType Directory -Force -Path "data", "data\home", ".secrets", "logs" | Out-Null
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

  $HealthUrl = "http://127.0.0.1:$env:HOST_PORT/health"
  $LastStatus = 0
  $LastMessage = $null
  $Healthy = $false
  for ($Attempt = 1; $Attempt -le 30; $Attempt++) {
    try {
      $Response = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 5
      $LastStatus = [int]$Response.StatusCode
      $Payload = $Response.Content | ConvertFrom-Json
      if ($LastStatus -eq 200 -and $Payload.ok -eq $true -and $Payload.mode -eq "studio" -and $Payload.studioBridge -eq $true) {
        $Healthy = $true
        break
      }
    } catch {
      $LastStatus = 0
      $Response = $_.Exception.Response
      if ($null -ne $Response) {
        try { $LastStatus = [int]$Response.StatusCode } catch {}
        if ($LastStatus -eq 503) {
          try {
            $Stream = $Response.GetResponseStream()
            if ($null -ne $Stream) {
              $Reader = New-Object IO.StreamReader($Stream)
              try {
                $Body = $Reader.ReadToEnd() | ConvertFrom-Json
                if ($Body.message -is [string] -and $Body.message.Trim().Length -gt 0) { $LastMessage = $Body.message.Trim() }
              } finally { $Reader.Dispose() }
            }
          } catch {}
        }
      }
    }
    Start-Sleep -Seconds 2
  }
  if (-not $Healthy) {
    [Console]::Error.WriteLine("Studio startup verification failed: $HealthUrl did not return ok:true, mode:studio, studioBridge:true.")
    if ($LastStatus -eq 503 -and $LastMessage) { [Console]::Error.WriteLine("宿主 /health 返回 503：$LastMessage") }
    [Console]::Error.WriteLine("Inspect container state with: docker compose --project-directory `"$Root`" -f `"$Root/config/docker/compose.yaml`" ps")
    [Console]::Error.WriteLine("Inspect startup logs with: docker compose --project-directory `"$Root`" -f `"$Root/config/docker/compose.yaml`" logs --tail=200 pi-manju")
    throw "pi-漫剧 failed Studio health verification."
  }
  Write-Host "pi-漫剧 is ready at http://127.0.0.1:$env:HOST_PORT/"
} finally {
  Pop-Location
}
