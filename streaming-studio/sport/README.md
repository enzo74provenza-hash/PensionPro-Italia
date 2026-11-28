# Studio Live, modulo Sport

Replay istantaneo, highlights, scouting di pallavolo e report finale.
Tutto il codice sportivo è in questa cartella. L'app principale chiama solo `initSport()` (in `js/app.js`).

## Replay e highlights (pannello «Replay e highlights» in regia)

- **⟲ REPLAY 10s** (pulsante grande): manda in diretta gli ultimi **10 secondi** dell'azione, con la scritta «REPLAY».
  Alla fine torna da solo al live; **■ Torna al live** lo interrompe prima. Tasto rapido: **R**.
- **La registrazione della partita non si interrompe**: l'app registra un *feed pulito* (la partita senza replay),
  mentre il replay va solo nella diretta. Si può disattivare in ⚙ Impostazioni → Video
  («Registra la partita senza i replay»).
- **▣ Live nel riquadro**: durante il replay chi guarda la diretta vede comunque il gioco in un riquadro «LIVE» nell'angolo.
- **🐢 Slow-mo**: replay a metà velocità (i 10 secondi durano 20).
- **Buffer**: si attiva da solo quando avvii la diretta o la registrazione (oppure con «Attiva buffer»).
  Registra a blocchi di 40 secondi che si sovrappongono di 15 secondi, quindi il replay ha sempre **10 secondi pieni**,
  anche subito dopo un cambio di blocco (fanno eccezione solo i primi 10 secondi dall'attivazione).
  Consuma un po' di batteria.
- **★ Highlight**: salva l'azione appena successa (10 s prima e 3 s dopo).
  Dallo scouting gli highlight si creano anche **in automatico** su ace, attacchi punto e muri punto.
- Per ogni highlight: **▶** lo manda in onda, **⬇** lo scarica come video, **✕** lo elimina.
  **🎬 Scarica montaggio** crea un unico video con tutte le azioni, ciascuna preceduta da un cartello con descrizione e minuto.
- Tasti rapidi con la tastiera: **R** replay, **H** highlight.

### 📁 Archivio highlight
Ogni highlight viene **salvato automaticamente sul tablet** e resta anche chiudendo l'app o spegnendo il tablet.
Dal pulsante **📁 Archivio**, nel riquadro «Replay e highlights», trovi gli highlight divisi per partita (squadre e data), ciascuno con:
- **👁 rivedi**, con anteprima nella finestra;
- **📺 manda in onda**;
- **⬇ scarica**;
- **✕ elimina**.

Per ogni partita puoi anche:
- creare il **🎬 montaggio** in un unico video;
- scaricare lo **🗜 ZIP** con tutti i video;
- **🗑 eliminare** la partita per liberare spazio. L'archivio indica quanto spazio occupa.

Il video di un tratto di registrazione viene salvato una volta sola anche se contiene più highlight.
Video singoli, montaggio e ZIP vengono preparati in tempo reale: servono circa tanti secondi quanto dura il video.
L'esportazione avviene in tempo reale, quindi una clip di 13 secondi richiede circa 13 secondi.

## Scouting pallavolo (pulsante «🏐 Scout» in alto)

1. **Squadre**: nomi, sigle, colori e giocatori, uno per riga nel formato `numero nome ruolo`.
2. **Partita e report**: formula (3 o 5 set), punti per set, squadra al servizio e rotazione iniziale
   (P1 = palleggiatore in zona 1).
3. **Scout**: tocca *giocatore → fondamentale → valutazione*.
   - Se il numero di maglia non si legge, salta il giocatore (pulsante **?**): l'azione viene contata per la squadra.
   - Dopo ogni azione l'app propone il fondamentale successivo più probabile
     (battuta → ricezione avversaria → attacco → difesa…).
   - Dopo battuta, ricezione, attacco o difesa puoi toccare la **zona** del campo.
     Per l'attacco tocchi prima la zona di partenza e poi la zona colpita.
   - Punteggio, set, battuta e **rotazioni** si aggiornano da soli. Usa **+1** per i punti senza azione registrata
     (es. un errore avversario non scoutato) e **↶ Annulla** per correggere.
   - Se registri la stessa azione dalle due parti (es. ace e ricezione errata, attacco murato e muro punto),
     il punto viene contato una volta sola.

| Valutazione | Battuta | Ricezione | Attacco | Muro | Difesa |
|---|---|---|---|---|---|
| `#` | Ace | Perfetta | Punto | Punto | Perfetta |
| `+` | Positiva | Positiva | Positivo | Positivo | Positiva |
| `!` | Media | Staccata | Rigiocato | Rigiocato | Rigiocabile |
| `-` | Facile | Negativa | Difeso | Toccato | Scarsa |
| `/` | Ritorno diretto | Ribaltata | Murato | Invasione | Ribaltata |
| `=` | Errore | Errore (ace subito) | Errore | Mani out | Errore |

4. **📝 Nota**: annotazione tattica con **minutaggio**: rotazione in difficoltà, zona scoperta, cambio palla mancato…
   Set, punteggio e rotazione vengono compilati da soli.
   Il minuto si riferisce alla **registrazione** in corso, altrimenti alla **diretta**, altrimenti all'apertura dell'app.
   Così ritrovi le azioni nel video registrato.

### Statistiche

- **Tabellino**, per set o per l'intera partita, per giocatore e per squadra: punti, ace, errori in battuta,
  attacchi punto, errori in attacco, murati, muri punto e % punto in attacco.
- **Analisi**:
  - ricezione: positiva, perfetta ed errori, per giocatore e per zona;
  - attacco: % punto ed efficienza per giocatore, per zona di partenza e di destinazione, e in base alla qualità della ricezione;
  - battuta;
  - **cambio palla e break-point per rotazione**, cambio palla per qualità di ricezione e contro i singoli battitori avversari;
  - zone del campo più attaccate dall'avversario;
  - **indicazioni** automatiche per l'allenamento e per la prossima partita.
- **Note**: annotazioni tattiche e azioni chiave (punti diretti ed errori) con il minuto.

### Report finale

Dalla scheda **Partita e report**:
- **📊 Report Excel** (.xlsx), con i fogli Riepilogo e indicazioni, Tabellino per set, Giocatori di ciascuna squadra,
  Ricezione, Attacco, Battuta, Rotazioni, Note e minutaggio, Eventi;
- **🖨 Report da stampare / PDF**: pagina stampabile (Condividi → Stampa → Salva come PDF);
- **💾 Salva partita / 📂 Apri partita**: backup in JSON, da conservare o da aprire su un altro dispositivo.

### Loghi, formazione e risultato

Nella scheda **Squadre** dello Scout, per ogni squadra:
- **logo**: dal dispositivo (📁) o dalle immagini del sito (🗂, cartella `media/`);
- **allenatore** e **formazione iniziale**: i sei titolari nelle posizioni 1–6 (rete in alto, posizione 1 = chi batte) e il libero;
- **🖼 Scarica immagine della formazione** (PNG 1920×1080).

Sorgenti da aggiungere alle scene (＋ Sorgenti):
- **📋 Formazione pallavolo**: il campo con i titolari (numero, nome, ruolo), il libero, l'allenatore e il logo.
  Senza formazione mostra l'elenco dei giocatori.
- **🏆 Risultato pallavolo**: loghi delle due squadre, set vinti e parziali.
  Il titolo si imposta da solo: «Fine 2° set», «Risultato finale»…
  Dalle proprietà puoi anche **scaricare l'immagine del risultato**.
- Dalla scheda **Partita e report**: **🖼 Immagine risultato 16:9** e **quadrata** (per Instagram e Facebook).

### Tabellone in diretta

Aggiungi la sorgente **Tabellone pallavolo** a una scena: mostra squadre, loghi, set vinti, parziali, punti e
squadra al servizio, aggiornati in tempo reale dallo scouting. Due stili: **compatto** (due righe, in un angolo) e
**barra larga** (da mettere in basso). Puoi spostarlo e ridimensionarlo come ogni altra sorgente.

## File

| File | Contenuto |
|---|---|
| `index.js` | collegamento con l'app: pannello replay, pulsante Scout, tabellone, tasti rapidi |
| `replay.js` | buffer di registrazione, lettore delle clip, esportazione video |
| `volley-model.js` | modello della partita: eventi, punteggio, set, rotazioni |
| `volley-stats.js` | tabellini, analisi e indicazioni |
| `volley-ui.js` | pannello di scouting |
| `report.js` | report Excel e pagina stampabile |
| `xlsx.js` | generatore di file Excel senza librerie esterne |
| `sport.css` | stili |
