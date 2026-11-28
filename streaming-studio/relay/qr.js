// Stampa nel terminale il codice QR del link che configura l'app sul tablet.
import qrcode from 'qrcode-terminal';

const text = process.argv[2];
if (!text) {
  console.error('Uso: node qr.js <link>');
  process.exit(1);
}
qrcode.generate(text, { small: true }, code => console.log(code));
