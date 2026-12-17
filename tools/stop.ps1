$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Push-Location $Root
try {
  docker compose --project-directory "$Root" -f "$Root/config/docker/compose.yaml" stop
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose failed to stop pi-漫剧." }
  Write-Host "pi-漫剧 is stopped. Project data and the encryption key were kept."
} finally {
  Pop-Location
}
