# Studio Live, cellulare e overlay esterni

Questa cartella contiene il collegamento del cellulare (telecamera senza fili e telecomando)
e gli overlay da sorgente esterna. L'app principale chiama solo `initRemote()` (in `js/app.js`).

## Cellulare (pulsante 📱 in alto)

Il tablet e il cellulare si trovano tramite il **server pubblico gratuito di PeerJS**.
Audio, video e comandi viaggiano poi **direttamente** tra i due dispositivi (WebRTC), e funziona anche su reti diverse.
Ogni link contiene un codice segreto: chi non ce l'ha viene rifiutato.
Con **Rigenera codici** invalidi tutti i link e i QR già distribuiti.

### Telecamera cellulare
1. 📱 → **Nuova telecamera** (oppure ＋ Sorgenti → *Telecamera cellulare*). Compare un QR.
2. Inquadra il QR con il cellulare, apri il link e tocca **Avvia telecamera**.
3. Il video arriva sul tablet come sorgente, da spostare e ridimensionare come le altre (anche come riquadro in sovrimpressione).
   - **Cambia fotocamera** e **Qualità** si possono cambiare senza interrompere il collegamento.
   - **Invia anche l'audio** aggiunge il microfono del cellulare al mixer.
4. Se il collegamento cade, il cellulare riprova da solo.
   Per ritrovare il QR: Proprietà della sorgente → **Collega il cellulare**.

Puoi collegare più cellulari: ogni sorgente «Telecamera cellulare» ha il suo QR.

### Zoom e inquadratura di tutto il campo
- **Sul cellulare**: riquadro *Zoom e inquadratura* con i pulsanti rapidi (**0,5× Grandangolo**, 1×, 2×, 4×),
  lo slider e il **pizzico a due dita** sull'anteprima.
- **Dal tablet**: nelle proprietà della sorgente ci sono **🔍＋ Avvicina**, **🔍－ Allontana**,
  **↔ Grandangolo: tutto il campo** e **1×**, che comandano lo zoom del cellulare durante la diretta.
- **Obiettivo**: se il cellulare espone più fotocamere, puoi scegliere quella grandangolare dall'elenco «Obiettivo».
- **Zoom digitale** (proprietà della sorgente sul tablet): per i cellulari che non permettono lo zoom dal browser.
  Ingrandisce l'immagine ricevuta, e con «Sposta inquadratura» segui l'azione. Oltre 2× l'immagine perde nitidezza.

**Fotocamera del tablet**: le stesse funzioni sono nelle proprietà della sorgente «Fotocamera»: zoom ottico
(Avvicina, Allontana, Grandangolo, 1×) con l'indicazione dei limiti del tablet, zoom digitale e spostamento dell'inquadratura.

**Dal telecomando** (📱 → Telecomando), per la fotocamera del tablet e per i cellulari collegati, puoi usare:
- zoom ottico 🔍＋ 🔍－ ↔ Largo 1×;
- zoom digitale ＋ － ⟲;
- spostamento dell'inquadratura ← ↑ ↓ →.

Così manovri l'inquadratura senza toccare il tablet sul supporto.

Lo zoom ottico e il grandangolo dipendono dal cellulare e da Chrome: molti Android recenti arrivano a 0,5×,
altri si fermano a 1× (in quel caso compare un avviso sul cellulare).

**Per inquadrare tutto il campo «come una GoPro»:**
1. usa il **grandangolo (0,5×)** e la qualità **1080p**;
2. tieni il cellulare **in orizzontale**, in alto e dietro la linea di fondo o a bordo campo all'altezza della rete
   (un treppiede o un'asta da 2–3 metri aiuta molto);
3. meglio la Wi-Fi della palestra o un cellulare in 4G/5G con segnale pieno, perché la qualità dipende dalla rete.


### Telecomando
📱 → **Telecomando** → inquadra il QR. Dal cellulare puoi:
- lanciare **⟲ REPLAY 10s**, tornare al live e segnare un **highlight**;
- **cambiare scena**;
- **mostrare o nascondere** ogni overlay e sorgente della scena attiva;
- **modificare i testi** in diretta (titoli, sottopancia, nomi…);
- aggiornare il **punteggio di pallavolo** (+1, time-out, annulla).

## Overlay da sorgente esterna (＋ Sorgenti)

### Immagine da link
Un'immagine PNG, JPG o GIF presa da un indirizzo web (sponsor, grafiche, tabelloni esterni).
- **Aggiorna ogni N secondi**: ricarica l'immagine, per esempio per una grafica che cambia sul server.
- Se il sito non ne permette l'uso diretto, attiva **Passa dal relay**: l'immagine la scarica il relay sul PC.
  Senza questo controllo, un'immagine non autorizzata bloccherebbe la diretta: l'app lo impedisce sempre.

### Pagina web (overlay)
Pagine di overlay come Singular.live, Uno, StreamElements, o una pagina tua.
Il browser di un tablet non può catturare pagine di altri siti, quindi la pagina viene **aperta dal relay sul PC**
con Edge o Chrome già installati, con **sfondo trasparente**, e inviata al tablet solo quando cambia (da 1 a 15 aggiornamenti al secondo).
- Serve il relay acceso (`Avvia relay Studio Live.bat`) e configurato nell'app.
- Le animazioni della pagina arrivano «a scatti» secondo gli aggiornamenti al secondo impostati: va bene per grafiche,
  punteggi e banner, meno per animazioni molto fluide.
- Il controllo degli overlay (mostra/nascondi, testi) si fa dalla piattaforma della pagina stessa;
  da Studio Live puoi mostrarla o nasconderla anche dal telecomando.

## File

| File | Contenuto |
|---|---|
| `host.js` | lato tablet: sorgente *Telecamera cellulare*, telecomando, finestre con QR |
| `external.js` | sorgenti *Immagine da link* e *Pagina web* |
| `libs.js` | caricamento di PeerJS e del generatore di QR, solo quando servono |
| `phone.html`, `phone.js`, `phone.css` | pagina che si apre sul cellulare |

Lato relay: `relay/overlay.js` (proxy `/fetch` e rendering delle pagine `/overlay`, con `puppeteer-core`).
Se il PC non trova Edge o Chrome, indica il browser con la variabile `BROWSER_PATH`.
