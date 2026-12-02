# Stoesst jede Minute die Automatisierung des Shops an (Auftraege abarbeiten, Feeds abgleichen,
# unbezahlte Bestellungen stornieren, aufraeumen) - fuer den Betrieb mit der eingebetteten Datenbank.
#
# Hintergrund: Die eingebettete Datenbank darf nur von EINEM Prozess geoeffnet werden. "npm run worker"
# waere ein zweiter Prozess neben dem Shop. Deshalb ruft dieses Skript stattdessen den Cron-Endpunkt
# des laufenden Shops auf; die Arbeit passiert dann im Shop-Prozess selbst.
#
# Voraussetzung: In der .env ist CRON_SECRET gesetzt und der Shop laeuft.
#
# Start (im Projektordner, eigenes PowerShell-Fenster offen lassen):
#   powershell -ExecutionPolicy Bypass -File deploy\windows\cron-schleife.ps1
#
# Parameter: -BaseUrl http://localhost:3000   -IntervalSeconds 60   -EnvFile .env

param(
    [string]$BaseUrl = "http://localhost:3000",
    [int]$IntervalSeconds = 60,
    [string]$EnvFile = ".env"
)

$ErrorActionPreference = "Stop"

function Read-CronSecret {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        throw "Datei $Path nicht gefunden. Skript im Projektordner starten."
    }
    $value = ""
    foreach ($line in Get-Content -LiteralPath $Path -Encoding UTF8) {
        if ($line -match '^\s*CRON_SECRET\s*=\s*(.*)$') {
            $value = $Matches[1].Trim()
        }
    }
    if ($value.Length -ge 2) {
        $first = $value.Substring(0, 1)
        $last = $value.Substring($value.Length - 1, 1)
        if (($first -eq '"' -and $last -eq '"') -or ($first -eq "'" -and $last -eq "'")) {
            $value = $value.Substring(1, $value.Length - 2)
        }
    }
    return $value
}

$secret = Read-CronSecret -Path $EnvFile
if ([string]::IsNullOrWhiteSpace($secret)) {
    throw "CRON_SECRET ist in $EnvFile nicht gesetzt. Ohne dieses Geheimnis ist der Cron-Endpunkt abgeschaltet."
}

$uri = $BaseUrl.TrimEnd("/") + "/api/cron"
$headers = @{ Authorization = "Bearer $secret" }
Write-Host "Automatisierung laeuft: $uri alle $IntervalSeconds Sekunden. Beenden mit Strg+C."

while ($true) {
    $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    try {
        $response = Invoke-RestMethod -Uri $uri -Method Post -Headers $headers -TimeoutSec 90
        if ($response.processed -gt 0) {
            Write-Host "$stamp  verarbeitet: $($response.processed)"
        }
    }
    catch {
        # Die Meldung enthaelt nie das Geheimnis; Details stehen im Fenster des Shops.
        Write-Host "$stamp  Aufruf fehlgeschlagen: $($_.Exception.Message)"
    }
    Start-Sleep -Seconds $IntervalSeconds
}
