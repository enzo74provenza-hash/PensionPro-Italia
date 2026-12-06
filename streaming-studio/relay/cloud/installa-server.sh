#!/usr/bin/env bash
# Studio Live — installazione del relay su un server Linux (Ubuntu 22.04/24.04),
# per esempio la macchina gratuita «Always Free» di Oracle Cloud.
#
# Uso (come script di avvio dell'istanza, oppure da terminale):
#   export RELAY_TOKEN="la-tua-password"      # facoltativo: altrimenti viene generata
#   curl -fsSL https://raw.githubusercontent.com/enzo74provenza-hash/PensionPro-Italia/main/streaming-studio/relay/cloud/installa-server.sh | sudo -E bash
#
# Variabili facoltative:
#   RELAY_TOKEN       password del relay (da inserire anche nell'app)
#   DOMINIO           nome del server; predefinito: <ip-con-trattini>.sslip.io
#   VIDEO_MODE        auto (predefinito) | copy | encode
#   RESTREAM_CLIENT_ID / RESTREAM_CLIENT_SECRET   per «Collega account Restream»
#   REPO / BRANCH     sorgente del codice (predefiniti: questo repository, main)
#
# Rilanciare lo script aggiorna il relay all'ultima versione mantenendo password e impostazioni.

set -euo pipefail
exec > >(tee -a /var/log/studio-live-install.log) 2>&1

REPO="${REPO:-https://github.com/enzo74provenza-hash/PensionPro-Italia.git}"
BRANCH="${BRANCH:-main}"
APP_URL="${APP_URL:-https://enzo74provenza-hash.github.io/PensionPro-Italia/}"
SRC=/opt/studio-live
DATA=/etc/studio-live
SVC=studio-live-relay
export DEBIAN_FRONTEND=noninteractive
export HOME="${HOME:-/root}"

step() { echo; echo "==> $*"; }
[ "$(id -u)" -eq 0 ] || { echo "Esegui lo script come amministratore (sudo)."; exit 1; }

step "Programmi necessari (ffmpeg, Node.js, Caddy)"
apt-get -o DPkg::Lock::Timeout=600 update -y
apt-get -o DPkg::Lock::Timeout=600 install -y ca-certificates curl git gnupg ffmpeg debian-keyring debian-archive-keyring apt-transport-https
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get -o DPkg::Lock::Timeout=600 install -y nodejs
fi
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get -o DPkg::Lock::Timeout=600 update -y
  apt-get -o DPkg::Lock::Timeout=600 install -y caddy
fi

step "Codice del relay"
if [ -d "$SRC/.git" ]; then
  git -C "$SRC" fetch --depth 1 origin "$BRANCH"
  git -C "$SRC" reset --hard FETCH_HEAD
else
  rm -rf "$SRC"
  git clone --depth 1 --branch "$BRANCH" --filter=blob:none --sparse "$REPO" "$SRC"
  git -C "$SRC" sparse-checkout set streaming-studio
fi
id studiolive >/dev/null 2>&1 || useradd --system --home "$SRC" --shell /usr/sbin/nologin studiolive
(cd "$SRC/streaming-studio/relay" && npm install --omit=dev --no-audit --no-fund)
chown -R studiolive:studiolive "$SRC"

step "Impostazioni"
mkdir -p "$DATA"
chmod 750 "$DATA"
if [ -n "${RELAY_TOKEN:-}" ]; then
  printf '%s' "$RELAY_TOKEN" > "$DATA/token"
elif [ ! -s "$DATA/token" ]; then
  tr -dc 'abcdefghijkmnpqrstuvwxyz23456789' < /dev/urandom | head -c 20 > "$DATA/token"
fi
TOKEN="$(cat "$DATA/token")"
if [ -z "${VIDEO_MODE:-}" ]; then
  # Server molto piccolo (1 processore): il video del tablet viene inoltrato senza ricodifica.
  if [ "$(nproc)" -lt 2 ]; then VIDEO_MODE=copy; else VIDEO_MODE=auto; fi
fi
if [ -n "${RESTREAM_CLIENT_ID:-}" ] && [ -n "${RESTREAM_CLIENT_SECRET:-}" ]; then
  printf '{"clientId":"%s","clientSecret":"%s"}\n' "$RESTREAM_CLIENT_ID" "$RESTREAM_CLIENT_SECRET" > "$DATA/restream.json"
fi
[ -f "$DATA/restream.json" ] && ln -sf "$DATA/restream.json" "$SRC/streaming-studio/relay/restream.json"
chown -R root:studiolive "$DATA"
chmod 640 "$DATA"/*

IP="$(curl -fsS4 --max-time 10 https://api.ipify.org || curl -fsS4 --max-time 10 https://ifconfig.me || true)"
[ -n "$IP" ] || { echo "Non riesco a scoprire l'indirizzo IP pubblico del server."; exit 1; }
if [ -z "${DOMINIO:-}" ]; then
  if [ -s "$DATA/dominio" ] && grep -q "^${IP//./-}\." "$DATA/dominio"; then DOMINIO="$(cat "$DATA/dominio")"
  else DOMINIO="${IP//./-}.sslip.io"; fi
fi
echo "$DOMINIO" > "$DATA/dominio"

cat > "$DATA/relay.env" <<ENV
RELAY_TOKEN=$TOKEN
PORT=8080
HOST=127.0.0.1
VIDEO_MODE=$VIDEO_MODE
RELAY_CLOUD=1
ENV
chown root:studiolive "$DATA/relay.env"; chmod 640 "$DATA/relay.env"

step "Servizio del relay (si avvia da solo all'accensione)"
cat > /etc/systemd/system/$SVC.service <<UNIT
[Unit]
Description=Studio Live relay (WebSocket -> RTMP)
After=network-online.target
Wants=network-online.target

[Service]
User=studiolive
WorkingDirectory=$SRC/streaming-studio/relay
EnvironmentFile=$DATA/relay.env
ExecStart=/usr/bin/env node server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable $SVC
systemctl restart $SVC

step "HTTPS automatico per $DOMINIO"
cat > /etc/caddy/Caddyfile <<CADDY
$DOMINIO {
	encode gzip
	reverse_proxy 127.0.0.1:8080
}
CADDY
systemctl enable caddy
systemctl restart caddy

step "Firewall del server (porte 80 e 443)"
# Le immagini Ubuntu di Oracle bloccano tutto tranne SSH con iptables.
if command -v iptables >/dev/null; then
  for p in 80 443; do
    iptables -C INPUT -p tcp --dport $p -m state --state NEW -j ACCEPT 2>/dev/null \
      || iptables -I INPUT 1 -p tcp --dport $p -m state --state NEW -j ACCEPT
  done
  if command -v netfilter-persistent >/dev/null; then netfilter-persistent save || true
  else apt-get -o DPkg::Lock::Timeout=600 install -y iptables-persistent && netfilter-persistent save || true; fi
fi
if command -v ufw >/dev/null && ufw status | grep -q active; then ufw allow 80/tcp; ufw allow 443/tcp; fi

# Comando di servizio: sudo studio-live info | log | aggiorna | riavvia
cat > /usr/local/bin/studio-live <<'CMD'
#!/usr/bin/env bash
DATA=/etc/studio-live
case "${1:-info}" in
  log) exec journalctl -u studio-live-relay -u caddy -f -n 50 ;;
  riavvia) systemctl restart studio-live-relay caddy && echo "Relay riavviato." ;;
  aggiorna) curl -fsSL https://raw.githubusercontent.com/enzo74provenza-hash/PensionPro-Italia/main/streaming-studio/relay/cloud/installa-server.sh | bash ;;
  # Usato da https://…/aggiorna?token=…: gira fuori dal servizio, che durante l'aggiornamento si riavvia.
  aggiorna-sfondo) exec systemd-run --unit="studio-live-aggiorna-$(date +%s)" --collect \
    bash -c 'curl -fsSL https://raw.githubusercontent.com/enzo74provenza-hash/PensionPro-Italia/main/streaming-studio/relay/cloud/installa-server.sh | bash' ;;
  *) cat "$DATA/info.txt" ;;
esac
CMD
chmod 755 /usr/local/bin/studio-live
# Permette al relay di avviare solo l'aggiornamento (pulsante/indirizzo /aggiorna, protetto dal token).
printf 'studiolive ALL=(root) NOPASSWD: /usr/local/bin/studio-live aggiorna-sfondo\n' > /etc/sudoers.d/studio-live.tmp
if visudo -cf /etc/sudoers.d/studio-live.tmp >/dev/null; then
  chmod 440 /etc/sudoers.d/studio-live.tmp && mv /etc/sudoers.d/studio-live.tmp /etc/sudoers.d/studio-live
else
  rm -f /etc/sudoers.d/studio-live.tmp
fi
systemctl restart $SVC

RELAY_URL="wss://$DOMINIO/relay"
LINK="${APP_URL}#relay=$(node -p 'encodeURIComponent(process.argv[1])' "$RELAY_URL")&token=$(node -p 'encodeURIComponent(process.argv[1])' "$TOKEN")"

step "Verifica (il certificato HTTPS può richiedere fino a un minuto)"
OK=no
for i in $(seq 1 30); do
  if curl -fsS --max-time 5 "https://$DOMINIO/health?token=$TOKEN" | grep -q '"tokenOk":true'; then OK=yes; break; fi
  sleep 4
done

cat > "$DATA/info.txt" <<INFO

  STUDIO LIVE — RELAY NEL CLOUD
  -----------------------------
  Indirizzo IP del server: $IP
  URL del relay:           $RELAY_URL
  Token del relay:         $TOKEN
  Modalità video:          $VIDEO_MODE

  Nel tablet: Studio Live > Impostazioni > Diretta > «Server cloud»:
  scrivi l'indirizzo IP e il token, poi tocca «Collega».
  Oppure apri questo link sul tablet:
  $LINK

  Comandi: sudo studio-live info | log | aggiorna | riavvia
  Dal browser:  https://$DOMINIO/log?token=…       (ultimi eventi)
                https://$DOMINIO/aggiorna?token=…  (aggiorna il relay)
INFO
chmod 640 "$DATA/info.txt"; chown root:studiolive "$DATA/info.txt"

cat "$DATA/info.txt"
(cd "$SRC/streaming-studio/relay" && node qr.js "$LINK") || true
if [ "$OK" = yes ]; then
  echo "  TUTTO PRONTO: il relay risponde su https://$DOMINIO"
else
  echo "  ATTENZIONE: https://$DOMINIO non risponde ancora."
  echo "  Controlla di aver aperto le porte 80 e 443 nella «Security List» di Oracle"
  echo "  (vedi la guida), poi aspetta qualche minuto: il certificato arriva da solo."
fi
