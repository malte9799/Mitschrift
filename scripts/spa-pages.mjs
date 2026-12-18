// Nach `vite build`: GitHub Pages kennt nur echte Dateien. Für feste App-Adressen legen wir eine Kopie von
// index.html als `<pfad>.html` an – Pages liefert `/impressum` dann mit Status 200 aus (statt über 404.html).
// Alle übrigen Adressen (z. B. /n/<id>) laufen weiter über 404.html; Freigabe-Links /s/<id> beantwortet der Worker.
import { copyFileSync } from 'node:fs';

const ROUTES = ['impressum', 'datenschutz', 'koppeln', 'app-login', 'handbuch', 'glossar', 'kalender', 'lernen', 'dateien', 'papierkorb'];

copyFileSync('dist/index.html', 'dist/404.html');
for (const r of ROUTES) copyFileSync('dist/index.html', `dist/${r}.html`);
