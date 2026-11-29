// Diagnosi del relay: capisce perché il tablet non riesce a usarlo e lo dice in chiaro.
//
// Il browser nasconde le risposte dei server che non le autorizzano (CORS), quindi
// si procede per gradi: /health del relay aggiornato → risposta generica → nessuna risposta.

export function relayHttpBase(relayUrl) {
  const u = new URL(relayUrl);
  u.protocol = u.protocol === 'ws:' ? 'http:' : 'https:';
  u.pathname = u.pathname.replace(/\/relay\/?$/, '') || '/';
  u.search = ''; u.hash = '';
  return u.toString().replace(/\/$/, '');
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

/**
 * Restituisce { ok, code, message, info }.
 * need: 'stream' | 'overlay' | 'restream' (per controllare i componenti necessari)
 */
export async function diagnoseRelay(settings, need = 'stream') {
  const relayUrl = (settings.relayUrl || '').trim();
  if (!relayUrl) return { ok: false, code: 'missing', message: 'Manca l\'URL del relay: collega il ☁️ Server cloud oppure avvia «Avvia relay Studio Live.bat» sul PC e scansiona il QR.' };
  let base;
  try { base = relayHttpBase(relayUrl); } catch { return { ok: false, code: 'invalid', message: 'L\'URL del relay non è valido: deve essere tipo wss://…trycloudflare.com/relay' }; }
  if (location.protocol === 'https:' && base.startsWith('http:') && !/localhost|127\.0\.0\.1/.test(base)) {
    return { ok: false, code: 'insecure', message: 'L\'URL del relay deve iniziare con wss:// (l\'app è in HTTPS).' };
  }
  const host = new URL(base).host;
  const cloud = /\.sslip\.io$|\.nip\.io$/.test(host);
  const token = settings.relayToken || '';

  let res;
  try {
    res = await withTimeout(fetch(`${base}/health?token=${encodeURIComponent(token)}`, { cache: 'no-store' }), 8000);
  } catch {
    // Nessuna risposta leggibile: il server esiste?
    let reachable = false;
    try { await withTimeout(fetch(`${base}/`, { mode: 'no-cors', cache: 'no-store' }), 8000); reachable = true; } catch { /* no */ }
    return reachable
      ? { ok: false, code: 'down', message: `L'indirizzo ${host} risponde, ma il relay non è attivo o è una versione vecchia. Sul PC chiudi le finestre del relay, riscarica main.zip, riavvia «Avvia relay Studio Live.bat» e riscansiona il nuovo QR.` }
      : cloud
        ? { ok: false, code: 'unreachable', message: `Il server cloud (${host}) non risponde. Controlla in Oracle Cloud che l'istanza sia accesa e che le porte 80 e 443 siano aperte (vedi la guida). Subito dopo l'installazione aspetta qualche minuto.` }
        : { ok: false, code: 'unreachable', message: `Il relay (${host}) non risponde. È acceso sul PC? L'indirizzo cambia a ogni avvio dello script: riscansiona il QR che vedi ora sul PC.` };
  }
  if (res.status === 404) {
    return { ok: false, code: 'old', message: 'Sul PC c\'è una versione vecchia del relay. Riscarica main.zip, estrailo in una cartella nuova e avvia lo script da lì, poi riscansiona il QR.' };
  }
  if (res.status >= 500) {
    if (cloud) return { ok: false, code: 'down', message: `Il server cloud risponde (errore ${res.status}) ma il relay è fermo: in Oracle Cloud riavvia l'istanza (Reboot) e riprova dopo un paio di minuti.` };
    return { ok: false, code: 'down', message: `Il tunnel risponde (errore ${res.status}) ma il relay sul PC è fermo: riavvia «Avvia relay Studio Live.bat» e riscansiona il QR.` };
  }
  let info;
  try { info = await res.json(); } catch { return { ok: false, code: 'weird', message: `Risposta inattesa dal relay (errore ${res.status}).` }; }
  if (info.tokenOk === false) return { ok: false, code: 'token', message: cloud || info.cloud ? 'Il token non è corretto: usa la password che hai scritto nello script di avvio del server (RELAY_TOKEN).' : 'Il token del relay non è corretto: riscansiona il QR del relay.', info };
  if (need === 'overlay') {
    if (!info.puppeteer) return { ok: false, code: 'nopuppeteer', message: 'Al relay manca il componente per le pagine web: chiudi il relay e riavvia «Avvia relay Studio Live.bat» (lo installa da solo).', info };
    if (!info.browser) return { ok: false, code: 'nobrowser', message: info.cloud ? 'Il server cloud non cattura le pagine web: per le grafiche usa gli overlay integrati (sottopancia, tabellone, immagini del sito).' : 'Il relay non trova Edge o Chrome sul PC: installane uno oppure imposta BROWSER_PATH.', info };
  }
  if (need === 'restream' && !info.restream) return { ok: false, code: 'norestream', message: 'Il relay non è configurato per Restream (Client ID e Client Secret).', info };
  return { ok: true, code: 'ok', message: `${info.cloud ? 'Server cloud' : 'Relay'} raggiungibile e aggiornato (${host})${info.videoMode === 'copy' ? ' · video inoltrato senza ricodifica' : ''}${info.browser ? ' · pagine web pronte' : ''}${info.restream ? ' · Restream configurato' : ''}.`, info };
}
