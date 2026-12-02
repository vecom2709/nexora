<#
.SYNOPSIS
  NEXORA - Ein-Kommando-Installation fuer die Entwicklung unter Windows.

.DESCRIPTION
  1. prueft Node.js (>= 22) und npm
  2. installiert die Abhaengigkeiten exakt nach package-lock.json (npm ci)
  3. legt .env aus .env.example an und erzeugt APP_SECRET und CRON_SECRET (eine vorhandene .env bleibt
     erhalten; nur leere APP_SECRET/CRON_SECRET werden ergaenzt)
  4. richtet die Datenbank ein (npm run setup: Migrationen, Steuersaetze, Grundeinstellungen, Kategorien)
  5. legt interaktiv das Eigentuemerkonto an (npm run admin:create, Passwort verdeckt)
  6. zeigt, wie Shop und Worker gestartet werden

  Es wird nichts gekauft, kein Vertrag geschlossen und kein Dienst eines Drittanbieters eingerichtet.
  Stripe, SMTP und Telegram bleiben "nicht verbunden", bis Sie die Zugangsdaten selbst in die .env eintragen.

.PARAMETER SkipInstall
  npm ci ueberspringen (Abhaengigkeiten bereits installiert).

.PARAMETER SkipAdmin
  Kein Eigentuemerkonto anlegen (spaeter: npm run admin:create).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1
#>
[CmdletBinding()]
param(
  [switch]$SkipInstall,
  [switch]$SkipAdmin
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version 3.0
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

function Write-Step([string]$Text) { Write-Host ""; Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "    $Text" -ForegroundColor Green }
function Write-Note([string]$Text) { Write-Host "    $Text" -ForegroundColor Yellow }
function Stop-Install([string]$Text) { Write-Host ""; Write-Host "FEHLER: $Text" -ForegroundColor Red; exit 1 }

# Zufallswerte aus dem Kryptografie-Generator des Systems (nie Get-Random).
function New-RandomBytes([int]$Count) {
  $bytes = New-Object byte[] $Count
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return ,$bytes
}
function New-Base64UrlSecret([int]$Bytes) {
  return [Convert]::ToBase64String((New-RandomBytes $Bytes)).TrimEnd("=").Replace("+", "-").Replace("/", "_")
}
function New-HexSecret([int]$Bytes) {
  return ((New-RandomBytes $Bytes) | ForEach-Object { $_.ToString("x2") }) -join ""
}

# Fuehrt einen Befehl aus und bricht bei Fehler ab (npm.cmd liefert den Rueckgabewert ueber $LASTEXITCODE).
function Invoke-Checked([string]$File, [string[]]$Arguments, [string]$What) {
  & $File @Arguments
  if ($LASTEXITCODE -ne 0) { Stop-Install "$What ist fehlgeschlagen (Rueckgabewert $LASTEXITCODE)." }
}

# Schreibt Textzeilen als UTF-8 ohne BOM (Node liest die .env sonst mit fremdem Zeichen am Anfang).
function Write-Utf8Lines([string]$Path, [string[]]$Lines) {
  $encoding = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, (($Lines -join "`n") + "`n"), $encoding)
}

Write-Host "NEXORA - Smart Shopping: Installation (Entwicklung, Windows)" -ForegroundColor White

# ---------------------------------------------------------------- 1. Node.js
Write-Step "Pruefe Node.js und npm"
$node = Get-Command node -ErrorAction SilentlyContinue
if ($null -eq $node) { Stop-Install "Node.js wurde nicht gefunden. Bitte Node.js 22 oder neuer (LTS) installieren: https://nodejs.org/" }
$nodeVersion = (& node --version).Trim()
if ($nodeVersion -notmatch '^v(\d+)\.') { Stop-Install "Unbekannte Node-Version: $nodeVersion" }
if ([int]$Matches[1] -lt 22) { Stop-Install "Node.js $nodeVersion ist zu alt. Benoetigt wird Version 22 oder neuer." }
$npm = Get-Command npm -ErrorAction SilentlyContinue
if ($null -eq $npm) { Stop-Install "npm wurde nicht gefunden (wird mit Node.js installiert)." }
Write-Ok "Node.js $nodeVersion, npm $((& npm --version).Trim())"
if (-not (Test-Path (Join-Path $Root "package-lock.json"))) { Stop-Install "package-lock.json fehlt - bitte im Projektordner ausfuehren." }

# ---------------------------------------------------------------- 2. Abhaengigkeiten
if ($SkipInstall) {
  Write-Step "Abhaengigkeiten: uebersprungen (-SkipInstall)"
} else {
  Write-Step "Installiere Abhaengigkeiten (npm ci)"
  Invoke-Checked "npm" @("ci", "--no-audit", "--no-fund") "npm ci"
  Write-Ok "Abhaengigkeiten installiert."
}

# ---------------------------------------------------------------- 3. .env
Write-Step "Konfiguration (.env)"
$envPath = Join-Path $Root ".env"
$examplePath = Join-Path $Root ".env.example"
if (-not (Test-Path $examplePath)) { Stop-Install ".env.example fehlt." }
if (Test-Path $envPath) {
  $lines = [System.IO.File]::ReadAllLines($envPath)
  Write-Ok ".env vorhanden - bestehende Werte bleiben unveraendert."
} else {
  $lines = [System.IO.File]::ReadAllLines($examplePath)
  Write-Ok ".env aus .env.example angelegt."
}
$changed = $false
for ($i = 0; $i -lt $lines.Length; $i++) {
  if ($lines[$i] -match '^APP_SECRET=\s*$') { $lines[$i] = "APP_SECRET=" + (New-Base64UrlSecret 48); $changed = $true; Write-Ok "APP_SECRET erzeugt (64 Zeichen)." }
  elseif ($lines[$i] -match '^CRON_SECRET=\s*$') { $lines[$i] = "CRON_SECRET=" + (New-HexSecret 24); $changed = $true; Write-Ok "CRON_SECRET erzeugt." }
}
if ($changed -or -not (Test-Path $envPath)) { Write-Utf8Lines $envPath $lines }
Write-Note "Die Geheimnisse werden nicht angezeigt. .env niemals weitergeben oder einchecken; getrennt von Sicherungen aufbewahren."
Write-Note "Stripe, SMTP und Telegram bleiben 'nicht verbunden', bis Sie die Zugangsdaten selbst eintragen (Testschluessel sk_test_...)."

# ---------------------------------------------------------------- 4. Datenbank
Write-Step "Richte die Datenbank ein (npm run setup)"
Invoke-Checked "npm" @("run", "setup") "npm run setup"

# ---------------------------------------------------------------- 5. Eigentuemerkonto
if ($SkipAdmin) {
  Write-Step "Eigentuemerkonto: uebersprungen (-SkipAdmin). Spaeter: npm run admin:create"
} elseif (-not [Environment]::UserInteractive -or [Console]::IsInputRedirected) {
  Write-Step "Eigentuemerkonto"
  Write-Note "Keine interaktive Konsole: Konto spaeter mit 'npm run admin:create' anlegen."
} else {
  Write-Step "Lege das Eigentuemerkonto an (npm run admin:create)"
  Write-Note "E-Mail-Adresse und ein Passwort mit mindestens 12 Zeichen eingeben; das Passwort wird nicht angezeigt."
  Invoke-Checked "npm" @("run", "admin:create") "npm run admin:create"
}

# ---------------------------------------------------------------- 6. Start
Write-Step "Fertig"
Write-Host @"
    Starten (zwei Fenster):
      npm run dev       Shop und Verwaltung: http://localhost:3000  (Verwaltung: /admin)
      powershell -ExecutionPolicy Bypass -File deploy\windows\cron-schleife.ps1
                        Hintergrundjobs (Rechnungen, E-Mails, Lieferanten, Sicherungen) ueber /api/cron

    Wichtig: Die eingebettete Datenbank (.data) vertraegt nur EIN Programm. "npm run worker"
    nicht parallel zum Shop starten - der Worker ist nur fuer den Betrieb mit PostgreSQL (Docker).

    Danach in der Verwaltung: Installation Center unter /admin/setup
    (Unternehmensdaten, Stripe-Test, E-Mail-Test, Steuern, Versand, Limits).
    Zwei-Faktor-Anmeldung einrichten: /admin/settings/account
"@
