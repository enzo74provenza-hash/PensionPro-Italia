# Studio Live - avvio automatico del relay per YouTube su Windows.
# Si avvia con un doppio clic su "Avvia relay Studio Live.bat".

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = 'Studio Live - Relay'

$AppUrl = 'https://enzo74provenza-hash.github.io/PensionPro-Italia/'
$Port = 8080
$TunnelLog = Join-Path $PSScriptRoot 'tunnel.log'

function Write-Step($text) { Write-Host ''; Write-Host "==> $text" -ForegroundColor Cyan }
function Stop-WithError($text) {
    Write-Host ''
    Write-Host "ERRORE: $text" -ForegroundColor Red
    Write-Host ''
    Read-Host 'Premi INVIO per chiudere'
    exit 1
}
function Update-Path {
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
                [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Test-Command($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }

function Install-IfMissing($command, $wingetId, $label) {
    if (Test-Command $command) { Write-Host "  [ok] $label"; return }
    if (-not (Test-Command 'winget')) {
        Stop-WithError "$label non e' installato e winget non e' disponibile. Installa '$label' a mano e riprova."
    }
    Write-Host "  [..] $label non trovato: lo installo (puo' chiedere conferma)..." -ForegroundColor Yellow
    winget install -e --id $wingetId --accept-source-agreements --accept-package-agreements | Out-Host
    Update-Path
    if (-not (Test-Command $command)) {
        Stop-WithError "$label e' stato installato, ma Windows non lo vede ancora. Chiudi questa finestra e fai di nuovo doppio clic sul file."
    }
    Write-Host "  [ok] $label installato" -ForegroundColor Green
}

Write-Host ''
Write-Host '  ======================================' -ForegroundColor Magenta
Write-Host '        STUDIO LIVE  -  RELAY RTMP       ' -ForegroundColor Magenta
Write-Host '  ======================================' -ForegroundColor Magenta

# 1. Programmi necessari
Write-Step 'Controllo i programmi necessari'
Update-Path
Install-IfMissing 'node' 'OpenJS.NodeJS.LTS' 'Node.js'
Install-IfMissing 'ffmpeg' 'Gyan.FFmpeg' 'ffmpeg'
Install-IfMissing 'cloudflared' 'Cloudflare.cloudflared' 'cloudflared'

# 2. Dipendenze del relay
if (-not (Test-Path (Join-Path $PSScriptRoot 'node_modules\puppeteer-core'))) {
    Write-Step 'Installo i componenti del relay (solo la prima volta)'
    & npm.cmd install --no-audit --no-fund | Out-Host
    if ($LASTEXITCODE -ne 0) { Stop-WithError 'npm install non e'' riuscito. Controlla la connessione a internet.' }
}

# 3. Token (password del relay): creato una volta e riutilizzato
$TokenFile = Join-Path $PSScriptRoot 'token.txt'
if (Test-Path $TokenFile) {
    $Token = (Get-Content $TokenFile -Raw).Trim()
} else {
    $chars = 'abcdefghijkmnpqrstuvwxyz23456789'.ToCharArray()
    $Token = -join (1..20 | ForEach-Object { $chars | Get-Random })
    Set-Content -Path $TokenFile -Value $Token -NoNewline
}

# 3b. Collegamento account Restream (facoltativo, chiesto solo la prima volta)
$RestreamFile = Join-Path $PSScriptRoot 'restream.json'
if (-not (Test-Path $RestreamFile)) {
    Write-Step 'Collegamento account Restream (facoltativo)'
    Write-Host '  Serve un''app gratuita su https://developers.restream.io (vedi README):'
    Write-Host "  come Redirect URI indica:  $AppUrl" -ForegroundColor White
    $answer = Read-Host '  Vuoi configurarlo adesso? (s/N)'
    if ($answer -match '^[sSyY]') {
        $clientId = (Read-Host '  Client ID').Trim()
        $clientSecret = (Read-Host '  Client Secret').Trim()
        if ($clientId -and $clientSecret) {
            @{ clientId = $clientId; clientSecret = $clientSecret } | ConvertTo-Json | Set-Content -Path $RestreamFile -Encoding UTF8
            Write-Host '  [ok] Restream configurato' -ForegroundColor Green
        }
    } else {
        '{}' | Set-Content -Path $RestreamFile -Encoding UTF8
        Write-Host '  Saltato. Per configurarlo in futuro cancella il file restream.json e riavvia.' -ForegroundColor DarkGray
    }
}

# 4. Avvio del relay in una finestra separata (li' vedi i messaggi di ffmpeg)
$busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($busy) { Stop-WithError "La porta $Port e' gia' in uso. Forse il relay e' gia' aperto in un'altra finestra?" }

Write-Step 'Avvio il relay'
$relayCmd = "`$Host.UI.RawUI.WindowTitle = 'Studio Live - Relay (non chiudere)'; " +
            "`$env:RELAY_TOKEN = '$Token'; `$env:PORT = '$Port'; node server.js"
$relay = Start-Process powershell -PassThru -WorkingDirectory $PSScriptRoot `
    -ArgumentList '-NoProfile', '-NoExit', '-Command', $relayCmd

$ready = $false
for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 500
    if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { $ready = $true; break }
}
if (-not $ready) { Stop-WithError 'Il relay non si e'' avviato. Guarda la finestra "Studio Live - Relay" per il motivo.' }
Write-Host "  [ok] Relay in ascolto sulla porta $Port" -ForegroundColor Green

# 5. Tunnel HTTPS gratuito di Cloudflare
Write-Step 'Apro il tunnel HTTPS (Cloudflare)'
if (Test-Path $TunnelLog) { Remove-Item $TunnelLog -Force }
$tunnel = Start-Process cloudflared -PassThru -NoNewWindow `
    -ArgumentList 'tunnel', '--no-autoupdate', '--url', "http://localhost:$Port" `
    -RedirectStandardError $TunnelLog -RedirectStandardOutput ($TunnelLog + '.out')

$PublicUrl = $null
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1
    if (Test-Path $TunnelLog) {
        $m = Select-String -Path $TunnelLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue |
             Select-Object -First 1
        if ($m) { $PublicUrl = $m.Matches[0].Value; break }
    }
    if ($tunnel.HasExited) { break }
}
if (-not $PublicUrl) {
    & taskkill /PID $relay.Id /T /F | Out-Null
    Stop-WithError "Il tunnel non si e' aperto. Controlla la connessione e riprova. Dettagli in: $TunnelLog"
}

$RelayUrl = ($PublicUrl -replace '^https://', 'wss://') + '/relay'
$ConfigLink = $AppUrl + '#relay=' + [uri]::EscapeDataString($RelayUrl) + '&token=' + [uri]::EscapeDataString($Token)
try { Set-Clipboard -Value $ConfigLink } catch { }

# Il tunnel puo' impiegare qualche secondo a diventare raggiungibile: lo verifico
Write-Step 'Verifico che il relay sia raggiungibile da internet'
$health = $null
for ($i = 0; $i -lt 30; $i++) {
    try {
        $health = Invoke-RestMethod -Uri "$PublicUrl/health?token=$Token" -TimeoutSec 5
        if ($health.app -eq 'studio-live-relay') { break }
    } catch { }
    $health = $null
    Start-Sleep -Seconds 2
}
if ($health) {
    Write-Host '  [ok] Relay raggiungibile attraverso il tunnel' -ForegroundColor Green
    if (-not $health.browser) { Write-Host '  [!] Edge/Chrome non trovato: le sorgenti "Pagina web" non funzioneranno' -ForegroundColor Yellow }
    if (-not $health.puppeteer) { Write-Host '  [!] Componente pagine web mancante: riavvia lo script' -ForegroundColor Yellow }
    Start-Sleep -Seconds 1
} else {
    Write-Host '  [!] Il tunnel non risponde ancora. Aspetta un minuto prima di usarlo;' -ForegroundColor Yellow
    Write-Host '      se il problema resta, chiudi tutto e riavvia questo file.' -ForegroundColor Yellow
    Start-Sleep -Seconds 4
}

Clear-Host
Write-Host ''
Write-Host '  TUTTO PRONTO!' -ForegroundColor Green
Write-Host ''
Write-Host '  1) Inquadra questo codice QR con la fotocamera del tablet' -ForegroundColor Yellow
Write-Host '     e apri il link: l''app si configura da sola.' -ForegroundColor Yellow
Write-Host ''
& node qr.js $ConfigLink
Write-Host ''
Write-Host '  Se il QR non funziona, inserisci a mano in Impostazioni > Diretta:' -ForegroundColor Yellow
Write-Host "     Modalita':        Relay RTMP"
Write-Host "     URL del relay:    $RelayUrl" -ForegroundColor White
Write-Host "     Token del relay:  $Token" -ForegroundColor White
Write-Host '     (il link completo e'' stato copiato negli appunti)' -ForegroundColor DarkGray
Write-Host ''
Write-Host '  2) Nell''app: Impostazioni > Diretta > tocca "Collega account Restream"' -ForegroundColor Yellow
Write-Host '     (se configurato) oppure scegli il servizio e incolla la chiave stream.' -ForegroundColor Yellow
Write-Host '  3) Tocca "Avvia diretta". I messaggi di ffmpeg appaiono nella' -ForegroundColor Yellow
Write-Host '     finestra "Studio Live - Relay".' -ForegroundColor Yellow
Write-Host ''
Write-Host '  NOTA: l''indirizzo del relay cambia a ogni avvio di questo file:' -ForegroundColor DarkGray
Write-Host '  ogni volta riscansiona il QR (la chiave YouTube resta salvata).' -ForegroundColor DarkGray
Write-Host ''
Write-Host '  Lascia aperta questa finestra durante la diretta.' -ForegroundColor Cyan
Read-Host '  Premi INVIO per fermare relay e tunnel'

Write-Host 'Chiusura in corso...'
try { & taskkill /PID $tunnel.Id /T /F | Out-Null } catch { }
try { & taskkill /PID $relay.Id /T /F | Out-Null } catch { }
Write-Host 'Relay e tunnel fermati. Puoi chiudere la finestra.' -ForegroundColor Green
