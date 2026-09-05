param([ValidateSet('setup', 'start', 'stop', 'status')][string]$Action = 'status')
$ErrorActionPreference = 'Stop'
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..'))
$localRoot = Join-Path $workspace '.local-postgres'
$binaryDir = Join-Path $localRoot 'pgsql/bin'
$clusterDir = Join-Path $localRoot 'cluster'
$privateDir = Join-Path $localRoot 'private'
$configFile = Join-Path $privateDir 'connection.json'
$portNumber = 55432
$pgCtl = Join-Path $binaryDir 'pg_ctl.exe'

function Invoke-PgCtl([string]$Operation) {
  $arguments = @('-D', ('"' + $clusterDir + '"'))
  if ($Operation -eq 'start') {
    $arguments += @('-l', ('"' + (Join-Path $localRoot 'server.log') + '"'), '-o', ('"-h 127.0.0.1 -p ' + $portNumber + ' -c timezone=UTC -c max_connections=20"'), '-w', '-t', '30', 'start')
  } elseif ($Operation -eq 'stop') {
    $arguments += @('-m', 'fast', '-w', '-t', '30', 'stop')
  } else { $arguments += 'status' }
  # No Windows service or visible helper window; only this explicit cluster.
  $process = Start-Process -FilePath $pgCtl -ArgumentList $arguments -WindowStyle Hidden -PassThru
  # Start-Process -Wait waits for descendants too (including the persistent server).
  # Wait for pg_ctl itself only.
  if (!$process.WaitForExit(45000)) { throw "pg_ctl $Operation did not complete within 45 seconds." }
  if ($process.ExitCode -ne 0) { throw "Local PostgreSQL $Operation failed (exit $($process.ExitCode)); see .local-postgres/server.log." }
}

if (!(Test-Path -LiteralPath $pgCtl)) { throw 'PostgreSQL binaries missing from .local-postgres/pgsql/bin.' }
if ($Action -eq 'status') {
  if (!(Test-Path -LiteralPath (Join-Path $clusterDir 'PG_VERSION'))) { Write-Output 'Local test cluster is not initialized.'; exit 0 }
  Invoke-PgCtl 'status'
  Write-Output 'Local test cluster is running. Endpoint: 127.0.0.1:55432; database: account_manager_test.'
  exit 0
}
if ($Action -eq 'stop') { Invoke-PgCtl 'stop'; Write-Output 'Local test PostgreSQL stopped.'; exit 0 }
if ($Action -eq 'start') { Invoke-PgCtl 'start'; Write-Output 'Local test PostgreSQL started on 127.0.0.1:55432.'; exit 0 }
if (Test-Path -LiteralPath $configFile) { throw 'Existing local credentials found; refusing to replace them.' }
$initialized = Test-Path -LiteralPath (Join-Path $clusterDir 'PG_VERSION')

$probe = [Net.Sockets.TcpClient]::new()
try {
  $pending = $probe.ConnectAsync('127.0.0.1', $portNumber)
  try { $occupied = $pending.Wait(1000) -and $probe.Connected } catch { $occupied = $false }
  if ($occupied -and !$initialized) { throw 'Port 55432 is occupied; no existing process will be stopped.' }
} finally { $probe.Dispose() }

New-Item -ItemType Directory -Path $privateDir -Force | Out-Null
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
& icacls.exe $privateDir /inheritance:r /grant:r "*${sid}:(OI)(CI)F" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not restrict credential directory permissions.' }
$testPassword = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$passwordFile = Join-Path $privateDir 'admin.pw'
if ($initialized) {
  # Resume only our incomplete setup, never initialize over an existing cluster.
  if (!(Test-Path -LiteralPath $passwordFile)) { throw 'Cannot resume without local setup credentials.' }
  $adminPassword = [IO.File]::ReadAllText($passwordFile)
} else {
  $adminPassword = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
  [IO.File]::WriteAllText($passwordFile, $adminPassword, [Text.UTF8Encoding]::new($false))
  & (Join-Path $binaryDir 'initdb.exe') -D $clusterDir -U am_local_admin --encoding=UTF8 --locale=C --auth=scram-sha-256 "--pwfile=$passwordFile"
  if ($LASTEXITCODE -ne 0) { throw 'Local test initdb failed; existing application databases were not involved.' }
}
# Protect the cluster too: it contains password verifiers and future synthetic test data.
& icacls.exe $clusterDir /inheritance:r /grant:r "*${sid}:(OI)(CI)F" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not restrict cluster permissions.' }
if ($occupied) { Invoke-PgCtl 'status' } else { Invoke-PgCtl 'start' }

$previousPassword = $env:PGPASSWORD
try {
  $env:PGPASSWORD = $adminPassword
  $roleSql = "CREATE ROLE am_test_owner LOGIN PASSWORD '$testPassword' NOSUPERUSER NOCREATEDB NOCREATEROLE;"
  $roleSql | & (Join-Path $binaryDir 'psql.exe') -h 127.0.0.1 -p $portNumber -U am_local_admin -d postgres -X -q -v ON_ERROR_STOP=1
  if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated test role.' }
  & (Join-Path $binaryDir 'createdb.exe') -h 127.0.0.1 -p $portNumber -U am_local_admin -O am_test_owner account_manager_test
  if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated test database.' }
  $config = @{ host = '127.0.0.1'; port = $portNumber; database = 'account_manager_test'; user = 'am_test_owner'; password = $testPassword; ssl = $false }
  [IO.File]::WriteAllText($configFile, ($config | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
} finally {
  $env:PGPASSWORD = $previousPassword
  $adminPassword = $null; $testPassword = $null; $roleSql = $null
}
Write-Output 'Isolated PostgreSQL ready: 127.0.0.1:55432 / account_manager_test.'
Write-Output 'Credentials are local-only under .local-postgres/private; no application env or production database was changed.'
