param(
  [Parameter(Mandatory = $true)]
  [string[]] $Ports
)

$ErrorActionPreference = "SilentlyContinue"
$currentPid = $PID
$processIds = New-Object System.Collections.Generic.HashSet[int]
$normalizedPorts = @(
  foreach ($portGroup in $Ports) {
    foreach ($portValue in ($portGroup.Split(','))) {
      $trimmed = $portValue.Trim()
      if ($trimmed) {
        [int] $trimmed
      }
    }
  }
)

foreach ($port in $normalizedPorts) {
  $connections = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
  foreach ($connection in $connections) {
    if ($connection.OwningProcess -and $connection.OwningProcess -ne $currentPid) {
      [void] $processIds.Add([int] $connection.OwningProcess)
    }
  }

  $netstatLines = @(netstat.exe -ano -p tcp | Select-String -Pattern (":{0}\s" -f $port))
  foreach ($line in $netstatLines) {
    $text = $line.Line.Trim()
    if ($text -match "\sLISTENING\s+(\d+)$") {
      $id = [int] $Matches[1]
      if ($id -ne $currentPid) {
        [void] $processIds.Add($id)
      }
    }
  }
}

foreach ($id in $processIds) {
  Write-Host ("Stopping PID {0}" -f $id)
  taskkill.exe /PID $id /T /F 2>$null | Out-Null
  Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
}

foreach ($id in $processIds) {
  Wait-Process -Id $id -Timeout 5 -ErrorAction SilentlyContinue
}

Start-Sleep -Milliseconds 500
