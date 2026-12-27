$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$PgBin = "C:\Program Files\PostgreSQL\14\bin"
$PgData = Join-Path $ProjectRoot ".pgdata"

if (Test-Path (Join-Path $PgData "postmaster.pid")) {
    & "$PgBin\pg_ctl.exe" -D $PgData stop -m fast
    Write-Host "PostgreSQL dev cluster stopped."
} else {
    Write-Host "PostgreSQL dev cluster is not running."
}
