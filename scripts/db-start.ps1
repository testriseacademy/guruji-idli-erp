$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$PgBin = "C:\Program Files\PostgreSQL\14\bin"
$PgData = Join-Path $ProjectRoot ".pgdata"
$EnvFile = Join-Path $ProjectRoot ".env"
$Port = 5433
$DbUser = "guruji_app"
$DbName = "guruji_idli_erp"

if (-not (Test-Path (Join-Path $PgBin "pg_ctl.exe"))) {
    throw "PostgreSQL 14 binaries not found at $PgBin. Set DATABASE_URL in .env manually to connect to your PostgreSQL server."
}

function New-RandomHex([int]$bytes = 16) {
    $buf = New-Object byte[] $bytes
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
    return ($buf | ForEach-Object { $_.ToString("x2") }) -join ""
}

$needInit = -not (Test-Path (Join-Path $PgData "PG_VERSION"))

if ($needInit) {
    Write-Host "Initializing project-local PostgreSQL 14 cluster in .pgdata on port $Port..."
    $dbPass = New-RandomHex 16
    $jwtSecret = New-RandomHex 32
    $pwFile = Join-Path $env:TEMP ("pg_pw_" + [guid]::NewGuid().ToString("N") + ".txt")
    [System.IO.File]::WriteAllText($pwFile, $dbPass, [System.Text.UTF8Encoding]::new($false))
    try {
        New-Item -ItemType Directory -Force -Path $PgData | Out-Null
        & "$PgBin\initdb.exe" -D $PgData -U $DbUser -E UTF8 --locale=C -A scram-sha-256 "--pwfile=$pwFile" | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "initdb failed with exit code $LASTEXITCODE" }
        Add-Content -Path (Join-Path $PgData "postgresql.conf") -Value "`nport = $Port`nlisten_addresses = '127.0.0.1'`n"
    } finally {
        if (Test-Path $pwFile) { Remove-Item $pwFile -Force }
    }

    if (-not (Test-Path $EnvFile)) {
        $envContent = @"
DATABASE_URL="postgresql://${DbUser}:${dbPass}@127.0.0.1:${Port}/${DbName}?schema=public"
JWT_SECRET="${jwtSecret}"
COMPANY_LEGAL_NAME="Guruji Idli Foods Pvt. Ltd."
COMPANY_DEFAULT_GSTIN="27AABCG1234F1Z5"
COMPANY_STATE_CODE="27"
UPLOAD_DIR="./uploads"
"@
        [System.IO.File]::WriteAllText($EnvFile, $envContent, [System.Text.UTF8Encoding]::new($false))
        Write-Host "Generated .env with local dev PostgreSQL credentials."
    }
}

$ErrorActionPreference = "Continue"
& "$PgBin\pg_isready.exe" -h 127.0.0.1 -p $Port -q
$isUp = ($LASTEXITCODE -eq 0)

if (-not $isUp) {
    $pidFile = Join-Path $PgData "postmaster.pid"
    if (Test-Path $pidFile) {
        $pidLine = (Get-Content $pidFile -First 1)
        $proc = $null
        if ($pidLine -match '^\d+$') {
            $proc = Get-Process -Id ([int]$pidLine) -ErrorAction SilentlyContinue
        }
        if (-not $proc) {
            Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
        }
    }

    Write-Host "Starting PostgreSQL 14 dev cluster on 127.0.0.1:$Port..."
    Start-Process -FilePath "$PgBin\postgres.exe" `
        -ArgumentList @("-D", "`"$PgData`"", "-p", "$Port") `
        -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $PgData "pg_stdout.log") `
        -RedirectStandardError (Join-Path $PgData "pg_stderr.log") | Out-Null
}

if (Test-Path $EnvFile) {
    $envLines = Get-Content $EnvFile
    foreach ($line in $envLines) {
        if ($line -match '^DATABASE_URL="postgresql://[^:]+:([^@]+)@') {
            $env:PGPASSWORD = $Matches[1]
        }
    }
}

$ready = $false
for ($i = 0; $i -lt 20; $i++) {
    $ping = & "$PgBin\psql.exe" -h 127.0.0.1 -p $Port -U $DbUser -d postgres -tAc "SELECT 1" 2>$null
    if ($LASTEXITCODE -eq 0 -and $ping -eq "1") {
        $ready = $true
        break
    }
    Start-Sleep -Seconds 1
}
$ErrorActionPreference = "Stop"

if (-not $ready) {
    throw "PostgreSQL failed to become ready on 127.0.0.1:$Port within 20s."
}

$exists = & "$PgBin\psql.exe" -h 127.0.0.1 -p $Port -U $DbUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DbName'"
if ($exists -ne "1") {
    Write-Host "Creating database $DbName..."
    & "$PgBin\createdb.exe" -h 127.0.0.1 -p $Port -U $DbUser $DbName
}
$env:PGPASSWORD = $null
Write-Host "PostgreSQL dev cluster ready on 127.0.0.1:$Port ($DbName)."
