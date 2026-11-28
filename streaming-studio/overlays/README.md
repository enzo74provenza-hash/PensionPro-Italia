# Overlay integrati (senza PC)

Grafiche disegnate direttamente dall'app: funzionano **senza PC e senza internet**, finiscono in diretta e
nella registrazione, e si comandano dal pannello Proprietà o dal **cellulare** (📱 → Telecomando).

| Sorgente (＋ Sorgenti) | Cosa fa | Dal telecomando |
|---|---|---|
| 🏷 **Sottopancia** | Nome e ruolo con fascia colorata e animazione d'entrata | mostra/nascondi, cambia nome e ruolo |
| 🔁 **Banner sponsor** | Loghi o banner che si alternano da soli con dissolvenza | mostra/nascondi |
| 📰 **Scritta scorrevole** | Fascia con testo che scorre ed etichetta fissa (es. LIVE) | mostra/nascondi, cambia testo ed etichetta |
| ⏱ **Timer / countdown** | Conto alla rovescia, cronometro o orologio | avvia, pausa, azzera, cambia la scritta |
| 🗂 **Immagine del sito** | Grafiche caricate nella cartella `media/` del sito | mostra/nascondi |
| 🏐 **Tabellone pallavolo** | Punteggio e set dallo scouting (modulo Sport) | +1, time-out, annulla |

Il sottopancia rifà l'animazione d'entrata ogni volta che lo rendi visibile o passi a una scena che lo contiene.

## Immagini senza PC

Il browser del tablet può usare liberamente solo le immagini **dello stesso sito dell'app**.
Per questo le grafiche vanno caricate nella cartella [`streaming-studio/media`](../media/README.md) del repository:
dopo la pubblicazione su Pages compaiono in «Immagine del sito» e nel «Banner sponsor».
Le immagini scelte dal dispositivo (📁) invece vengono salvate nell'app, quindi rimpicciolite per non riempire la memoria.

## Pagine di overlay (Uno, Singular…)

Sono pagine web animate: il tablet da solo non può catturarle dentro il video (limite di sicurezza dei browser),
quindi richiedono il relay sul PC (sorgente «Pagina web»). Tabellone punteggio, sottopancia,
scritta scorrevole e countdown, che sono gli overlay più usati di Uno, sono già integrati qui.
