# Studio Live — regia di streaming per tablet

App di regia in stile OBS che gira **nel browser del tablet** (iPad o Android) e si
installa sulla schermata Home come un'app (PWA). Non richiede app store né compilazione.

## Funzioni

- **Scene** multiple con transizioni (dissolvenza o taglio) e cambio scena con un tocco
- **Sorgenti**: fotocamera anteriore/posteriore, file video (con audio), immagini/loghi,
  testo (con `{ora}` e `{data}` che si aggiornano da soli), riquadri colorati o sfumati,
  condivisione schermo (dove il browser la supporta)
- **Editor touch** sull'anteprima: trascina per spostare, angoli per ridimensionare,
  pizzico a due dita, calamita su bordi e centro, blocca/nascondi le sorgenti
- **Mixer audio** con vu-meter, volume e muto per microfono e sorgenti video; monitor in cuffia
- **Diretta** via WHIP (WebRTC) oppure via **relay RTMP** verso YouTube, Twitch o Facebook
- **Registrazione locale** (MP4 su iPad/Safari, WebM o MP4 su Android/Chrome) e istantanee PNG
- Uscita 480p/720p/1080p o **verticale 9:16**, 24/30/60 fps, bitrate regolabile
- Schermo sempre acceso durante la diretta, configurazione salvata sul dispositivo, uso offline
- **Overlay integrati senza PC** (cartella [`overlays/`](overlays/README.md)): sottopancia animato, banner sponsor a
  rotazione, scritta scorrevole, timer/countdown e immagini caricate nella cartella [`media/`](media/README.md) del sito
- **Cellulare** (cartella [`remote/`](remote/README.md)): il cellulare come **telecamera senza fili** e come
  **telecomando** (scene, overlay, testi, replay, punteggio), collegato con un QR
- **Overlay esterni**: immagini da link aggiornate da sole e **pagine web di overlay** (tramite il relay sul PC)
- **Sport** (cartella [`sport/`](sport/README.md)): replay istantaneo con slow-motion, highlights (anche
  automatici) con esportazione e montaggio, **scouting pallavolo** con tabellino, analisi di ricezione, attacco
  e rotazioni, note tattiche con minutaggio, report Excel e tabellone in sovrimpressione

## Requisiti del tablet

| | iPad | Android |
|---|---|---|
| Browser | Safari (iPadOS 16.4 o successivo) | Chrome 100 o successivo |
| Fotocamera, microfono, registrazione | ✅ | ✅ |
| Diretta WHIP | ✅ | ✅ |
| Condivisione schermo | ❌ (limite di iPadOS) | ❌ su quasi tutti i tablet |

La pagina **deve essere aperta in HTTPS**, altrimenti il browser blocca fotocamera e microfono.

## 1. Aprire l'app sul tablet

**Opzione A, GitHub Pages (consigliata):** dopo il merge su `main` va in Settings → Pages
e scegli come sorgente **GitHub Actions**. Il workflow `studio-live-pages.yml` pubblica
l'app su `https://<utente>.github.io/<repository>/`. Aprila dal tablet, poi
**Condividi → Aggiungi alla schermata Home** (iPad) oppure **⋮ → Installa app** (Android).

**Opzione B, dal relay:** il server relay serve anche l'app (vedi sotto).

## 2. Andare in diretta

Un browser non può inviare RTMP direttamente, quindi ci sono due modalità
(⚙ Impostazioni → Diretta).

### WHIP (diretto dal tablet, senza server)

Inserisci l'URL WHIP e il token forniti dal servizio. Funziona con:
- **Twitch** (beta): scegli il preset «Twitch»; il token è la tua chiave di stream
- **Cloudflare Stream**, Dolby.io/Millicast, LiveKit, Ant Media
- un server **MediaMTX** tuo, che può anche rilanciare in RTMP verso YouTube
- **OBS Studio 30+** su un PC, come sorgente WHIP

### Relay nel cloud, senza PC acceso (consigliato)

Il relay gira su un server gratuito di Oracle Cloud, sempre acceso, con un indirizzo che non cambia.
Si configura una volta sola, poi basta il tablet: guida passo passo in
[`relay/cloud/README.md`](relay/cloud/README.md). Nell'app: ⚙ Impostazioni → Diretta → **☁️ Server cloud**.

### Relay su Windows con un doppio clic

1. Scarica il progetto: https://github.com/enzo74provenza-hash/PensionPro-Italia/archive/refs/heads/main.zip
   ed estrai lo ZIP (tasto destro → *Estrai tutto*).
2. Apri la cartella `streaming-studio\relay` e fai doppio clic su **`Avvia relay Studio Live.bat`**.
   - Se Windows mostra «Windows ha protetto il PC», scegli *Ulteriori informazioni → Esegui comunque*.
   - La prima volta installa da solo Node.js, ffmpeg e cloudflared (con winget) e può chiedere conferma.
     Se dice che serve riaprire, chiudi la finestra e fai di nuovo doppio clic.
3. Quando compare **TUTTO PRONTO**, inquadra il codice QR con la fotocamera del tablet e apri il link:
   l'app imposta da sola modalità relay, indirizzo e token.
4. Nell'app: ⚙ Impostazioni → Diretta → Servizio **YouTube**, incolla la chiave stream e salva.
5. Tocca **Avvia diretta**. Lascia aperte le finestre del relay finché sei in diretta;
   premi INVIO nella finestra principale per fermare tutto.

L'indirizzo del tunnel cambia a ogni avvio: ogni volta riscansiona il QR (la chiave YouTube resta salvata).
Su iPad il QR si apre in Safari: se usi l'app dalla schermata Home, che ha impostazioni separate,
inserisci URL e token a mano copiandoli dalla finestra del relay.

### Restream (multistreaming su più piattaforme)

Restream riceve la tua diretta e la rilancia insieme su YouTube, Twitch, Facebook, LinkedIn ecc.
Anche Restream si usa tramite il relay.

**Modo semplice, chiave a mano:** in ⚙ Impostazioni → Diretta scegli Servizio **Restream**
(il server `rtmp://live.restream.io/live` si compila da solo) e incolla la chiave stream che trovi
su restream.io nella sezione *Stream settings / Impostazioni stream*.

**Modo automatico, «Collega account Restream»:** accedi con il tuo account e la chiave viene
inserita da sola. Va preparato una volta:

1. Su https://developers.restream.io accedi con il tuo account Restream e crea una nuova applicazione.
2. Come **Redirect URI** indica l'indirizzo esatto dell'app, ad esempio
   `https://enzo74provenza-hash.github.io/PensionPro-Italia/` (con la barra finale).
3. Abilita il permesso di lettura della chiave di stream (*Stream Key – read*) e, se c'è, quello del profilo.
4. Copia **Client ID** e **Client Secret**. Al primo avvio di `Avvia relay Studio Live.bat` lo script
   te li chiede e li salva in `relay\restream.json`, che non finisce mai su GitHub.
   In alternativa usa le variabili `RESTREAM_CLIENT_ID` e `RESTREAM_CLIENT_SECRET`.
5. Nell'app, con il relay collegato: ⚙ Impostazioni → Diretta → **🔗 Collega account Restream**,
   accedi e autorizza. Torna a Studio Live: chiave e server sono già inseriti, quindi salva.

Il Client Secret resta sul tuo PC: lo scambio con Restream lo fa il relay, e all'app arriva solo la
chiave di stream. Per cambiare credenziali cancella `restream.json` e riavvia lo script.

### Relay RTMP manuale (YouTube, Twitch, Facebook…)

Sul PC o server serve Node.js 18+ e ffmpeg:

```bash
cd streaming-studio/relay
npm install
RELAY_TOKEN=una-password-lunga TLS_CERT=cert.pem TLS_KEY=key.pem npm start
```

Poi, nelle impostazioni dell'app:
- URL del relay: `wss://indirizzo-del-server:8443/relay`
- Token del relay: lo stesso `RELAY_TOKEN`
- Servizio, server RTMP e chiave stream del tuo canale

Il relay riceve il video dal tablet via WebSocket e lo ricodifica in H.264/AAC con
ffmpeg verso il server RTMP. Se non hai un certificato, puoi esporre il relay
(avviato senza TLS sulla porta 8080) tramite un tunnel HTTPS come Cloudflare Tunnel
(`cloudflared tunnel --url http://localhost:8080`) e usare l'indirizzo `wss://…/relay`
che ottieni. In quel caso puoi aprire l'app direttamente dallo stesso indirizzo.

## Disposizione della regia

Il **video resta sempre al centro** e si allarga da solo quando liberi spazio.

- **Ogni pannello** (Scene, Sorgenti, Transizione, Mixer, Diretta e registrazione, Replay e highlights, Proprietà)
  ha una barra con questi comandi: **◀ ▼ ▶** per spostarlo a sinistra, sotto il video o a destra, **–** per ridurlo alla sola barra
  e **✕** per nasconderlo.
- **Colonne laterali**: trascina il loro bordo verso il video per stringerle o allargarle.
- **🧩 Layout** (in alto):
  - riattiva i pannelli nascosti e cambia la loro posizione e il loro ordine;
  - disposizioni pronte: **Regia completa**, **Partita** (video grande con scene, comandi e replay), **Solo essenziale**;
  - colonne strette, normali o larghe.
- **🎬 Focus** (oppure il tasto **F**): video a tutto schermo con una barra di comandi essenziali
  (Diretta, Rec, Replay, Highlight, scene). Si esce con **✕** o con **Esc**.
- La disposizione resta salvata sul tablet.

## Qualità automatica in base alla connessione

Con **⚙ Impostazioni → Video → Qualità automatica**, attiva di default, l'app sceglie da sola la qualità della diretta:

- **All'avvio della diretta** misura in pochi secondi la velocità di upload e sceglie il profilo.
  La misura è precisa con il relay; senza relay è una stima del browser.

  | Upload | Qualità |
  |---|---|
  | ≥ 9 Mbps | 1080p · 6000 kbps |
  | ≥ 6,5 Mbps | 1080p · 4500 kbps |
  | ≥ 4,5 Mbps | 720p · 3000 kbps |
  | ≥ 3 Mbps | 720p · 2000 kbps |
  | ≥ 1,8 Mbps | 540p · 1200 kbps |
  | ≥ 1 Mbps | 360p · 700 kbps |
  | meno | 360p · 450 kbps (con avviso) |

  Non si supera mai la risoluzione delle scene né il 70% dell'upload misurato.
- **Durante la diretta con WHIP** la qualità segue la rete in continuazione, senza interruzioni:
  scende quando la banda cala e risale quando migliora. In alto vedi la banda stimata e la risoluzione inviata.
- **Durante la diretta con il relay**, se l'upload non regge (i dati si accumulano), l'app scende di un livello,
  al massimo uno ogni 15 secondi, con una riconnessione di 1–2 secondi.
- La composizione delle scene non cambia: viene ridotto solo il video inviato.
- Il pulsante **📶 Prova connessione** mostra in anticipo la qualità che verrebbe usata.

## Consigli

- Usa il Wi-Fi, con un upload stabile di almeno 1,5 volte il bitrate video
- Su iPad tieni l'app in primo piano: se la chiudi o cambi app, il sistema sospende la diretta
- 720p a 30 fps e 2500 kbps è un buon compromesso per la maggior parte dei tablet
- La chiave di stream resta salvata solo nel browser del tablet
- I file video aggiunti come sorgente vanno riselezionati dopo aver riaperto l'app

## Struttura

```
streaming-studio/
├── index.html, css/, icons/, manifest.webmanifest, sw.js
├── js/
│   ├── app.js         interfaccia, scene, sorgenti, impostazioni
│   ├── compositor.js  composizione delle scene sul canvas e transizioni
│   ├── sources.js     tipi di sorgente (fotocamera, testo, immagine…)
│   ├── editor.js      interazione touch sull'anteprima
│   ├── audio.js       mixer Web Audio e vu-meter
│   ├── output.js      registrazione, WHIP, relay, blocco schermo
│   └── media.js       accesso a fotocamere e file
├── sport/           replay, highlights, scouting pallavolo (vedi sport/README.md)
├── overlays/        overlay integrati senza PC (vedi overlays/README.md)
├── media/           immagini per gli overlay, pubblicate con l'app (vedi media/README.md)
├── remote/          cellulare (telecamera e telecomando) e overlay esterni (vedi remote/README.md)
└── relay/
    ├── server.js                    relay WebSocket → RTMP (Node + ffmpeg)
    ├── Avvia relay Studio Live.bat  avvio con doppio clic su Windows
    ├── avvia-relay.ps1              installa, avvia relay + tunnel, mostra il QR
    ├── restream.js                  collegamento account Restream (OAuth)
    └── qr.js                        stampa il codice QR di configurazione
```

Per provarlo in locale su un computer: `cd relay && npm install && npm start`, poi apri
`http://localhost:8080` (su localhost il browser permette la fotocamera anche senza HTTPS).
