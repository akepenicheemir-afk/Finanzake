// Genera dist/finanzake.html: la app en un solo archivo (CSS y JS en línea).
// Uso: node scripts/build-single.mjs [--fragment]
//   --fragment  omite <!doctype>/<html>/<head>/<body> (formato para publicarla como página en claude.ai)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fragment = process.argv.includes('--fragment');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const css = readFileSync(join(root, 'styles.css'), 'utf8');
const js = [readFileSync(join(root, 'shared', 'schedule.js'), 'utf8'), readFileSync(join(root, 'app.js'), 'utf8')].join('\n').replace(/<\/script/gi, '<\\/script');

const body = html.split('<!--APP-->')[1].split('<!--/APP-->')[0].trim();
const fonts = html.match(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]+>/)[0];

const head = `<title>Finanzake</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
${fonts}
<style>
${css}
</style>`;

const out = fragment
  ? `${head}\n${body}\n<script>\n${js}\n</script>\n`
  : `<!doctype html>\n<html lang="es">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n${head}\n</head>\n<body>\n${body}\n<script>\n${js}\n</script>\n</body>\n</html>\n`;

mkdirSync(join(root, 'dist'), { recursive: true });
const file = join(root, 'dist', fragment ? 'finanzake-fragment.html' : 'finanzake.html');
writeFileSync(file, out);
console.log(`Escrito ${file} (${(out.length / 1024).toFixed(1)} KB)`);
