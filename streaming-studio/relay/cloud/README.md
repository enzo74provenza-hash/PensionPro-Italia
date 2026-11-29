# Relay nel cloud: diretta senza PC acceso

Il relay è il programma che riceve il video dal tablet e lo invia a Restream, YouTube o Twitch.
Qui lo installiamo su un **server gratuito di Oracle Cloud** («Always Free»), sempre acceso.
Dopo la prima configurazione ti basta il tablet: niente PC, niente QR da riscansionare.
L'indirizzo resta sempre lo stesso.

Ci vogliono circa 20 minuti, una volta sola. Puoi fare tutto anche dal tablet: nel browser attiva
**«Sito desktop»** (menu ⋮), perché la console di Oracle è pensata per lo schermo grande.

> Per la diretta serve comunque una buona connessione sul posto: almeno **3 Mbps in upload**.

---

## 1. Crea l'account Oracle Cloud (gratuito)

1. Vai su **https://signup.cloud.oracle.com** e registrati.
2. Come **Home Region** scegli **Italy Northwest (Milan)** oppure **Germany Central (Frankfurt)**.
   La regione non si può cambiare dopo.
3. Oracle chiede una carta di credito **solo per verificare l'identità**. Le risorse «Always Free»
   che usiamo non costano nulla. Non attivare servizi a pagamento.

## 2. Scegli la password del relay

Inventa una password di **sole lettere e numeri**, senza spazi né simboli, per esempio `partitapolitema2026`.
Ti servirà due volte: nello script qui sotto e nell'app.

## 3. Crea il server

Nella console di Oracle: menu ☰ → **Compute** → **Instances** → **Create instance**.

1. **Name:** `studio-live`.
2. **Image and shape** → *Edit*:
   - **Image:** *Canonical Ubuntu* **24.04** (va bene anche 22.04).
   - **Shape:** *Ampere* → **VM.Standard.A1.Flex**, con **2 OCPU** e **12 GB** di memoria.
     È nel piano gratuito: c'è l'etichetta *Always Free-eligible*.
   - Se Oracle risponde **«Out of capacity»**, scegli invece *Specialty and previous generation* →
     **VM.Standard.E2.1.Micro** (anche lui gratuito). È più piccolo, ma basta: il relay inoltra il
     video del tablet senza ricodificarlo.
3. **Networking:** lascia *Create new virtual cloud network* e *public subnet*.
   Controlla che **Assign a public IPv4 address** sia attivo.
4. **Add SSH keys:** lascia *Generate a key pair for me* e tocca **Save private key**.
   Normalmente non serve, ma conservala.
5. Apri **Show advanced options** → scheda **Management** → **Initialization script** →
   *Paste cloud-init script*. Incolla questo testo e **sostituisci la password** con la tua:

   ```bash
   #!/bin/bash
   export RELAY_TOKEN="scrivi-qui-la-tua-password"
   curl -fsSL https://raw.githubusercontent.com/enzo74provenza-hash/PensionPro-Italia/main/streaming-studio/relay/cloud/installa-server.sh | bash
   ```

6. Tocca **Create**. Quando lo stato diventa verde (**Running**), copia il **Public IP address**
   (per esempio `130.61.22.10`).

## 4. Apri le porte 80 e 443

Senza questo passaggio il tablet non riesce a raggiungere il server.

1. Nella pagina dell'istanza, sezione **Primary VNIC**, tocca il nome della **Subnet**.
2. Apri **Security Lists** (o la scheda *Security*) → **Default Security List for …**.
3. **Add Ingress Rules** e compila:
   - **Source CIDR:** `0.0.0.0/0`
   - **IP Protocol:** TCP
   - **Destination Port Range:** `80,443`
4. Tocca **Add Ingress Rules**.

## 5. Controlla che il relay sia pronto

L'installazione parte da sola e dura **5–10 minuti**.
Poi apri nel browser questo indirizzo, scrivendo l'IP con i **trattini** al posto dei punti:

```
https://130-61-22-10.sslip.io/health
```

Se vedi una riga che inizia con `{"app":"studio-live-relay"`, il relay è pronto.
Se la pagina non si apre, aspetta ancora qualche minuto e controlla il punto 4.

## 6. Collega l'app (una volta sola)

1. In Studio Live: ⚙ **Impostazioni** → **Diretta** → apri **☁️ Server cloud**.
2. Scrivi l'**indirizzo IP** del server e la **password** del punto 2, poi tocca **☁️ Collega**.
   L'app compila da sola l'URL del relay (`wss://130-61-22-10.sslip.io/relay`).
3. **Servizio:** Restream, poi incolla la **chiave stream** di Restream.
4. **Salva** e tocca **▶ Avvia diretta**.

D'ora in poi basta aprire l'app e andare in diretta.

---

## Domande frequenti

**Quanto costa?** Niente, finché usi le risorse *Always Free*. Il traffico in uscita gratuito è
10 TB al mese: centinaia di partite.

**Il server si è spento?** Oracle può fermare le istanze gratuite rimaste inattive a lungo.
Nella console apri l'istanza e tocca **Start**: il relay riparte da solo e l'indirizzo IP resta lo stesso.
Se succede spesso, puoi passare l'account a *Pay As You Go*: le risorse Always Free restano gratuite
e Oracle non le ferma più.

**«Collega account Restream» sul server cloud.** Prepara l'app su developers.restream.io (vedi il
README principale) e aggiungi queste due righe allo script di avvio, prima della riga `curl`:

```bash
export RESTREAM_CLIENT_ID="..."
export RESTREAM_CLIENT_SECRET="..."
```

Se il server esiste già, usa il terminale (vedi sotto):
`sudo RESTREAM_CLIENT_ID=... RESTREAM_CLIENT_SECRET=... studio-live aggiorna`.
In ogni caso la chiave di Restream inserita a mano funziona sempre.

**Sorgenti «Pagina web».** Sul server cloud non sono disponibili. Usa gli overlay integrati
dell'app: sottopancia, tabellone, sponsor, immagini del sito.

**Terminale del server (per esperti).** Nella console di Oracle apri **Cloud Shell** (icona `>_`)
e collegati con `ssh -i chiave-privata.key ubuntu@IP`. Comandi disponibili:

| Comando | A cosa serve |
|---|---|
| `sudo studio-live info` | indirizzo, token e link di configurazione |
| `sudo studio-live log` | messaggi del relay e di ffmpeg in tempo reale |
| `sudo studio-live aggiorna` | aggiorna il relay all'ultima versione |
| `sudo studio-live riavvia` | riavvia il relay |

Il resoconto dell'installazione è in `/var/log/studio-live-install.log`.

**Altri server.** Lo script funziona su qualsiasi server Ubuntu 22.04/24.04 con IP pubblico.
Avvialo da amministratore:

```bash
curl -fsSL https://raw.githubusercontent.com/enzo74provenza-hash/PensionPro-Italia/main/streaming-studio/relay/cloud/installa-server.sh | sudo RELAY_TOKEN=la-tua-password bash
```
