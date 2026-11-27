// Servidor local que imita a Vercel: sirve los archivos de la app y las funciones de /api.
// Uso: DATABASE_URL=... APP_PASSWORD=... node scripts/dev-server.mjs [puerto]
// (para un Postgres local normal usa FZ_TEST_PG=postgres://... en lugar de DATABASE_URL)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, dirname, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

export function createDevServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const api = url.pathname.match(/^\/api\/([a-z-]+)$/);
    if (api) {
      try {
        const mod = await import(pathToFileURL(join(root, 'api', `${api[1]}.js`)).href);
        return await mod.default(req, res);
      } catch (e) {
        if (e.code === 'ERR_MODULE_NOT_FOUND') { res.statusCode = 404; return res.end('not found'); }
        console.error(e); res.statusCode = 500; return res.end('error');
      }
    }
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (path.endsWith('/')) path += 'index.html';
    const file = join(root, path);
    if (!file.startsWith(root) || path.includes('/api/_lib')) { res.statusCode = 403; return res.end(); }
    try {
      if (!(await stat(file)).isFile()) throw new Error();
      res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream');
      res.end(await readFile(file));
    } catch { res.statusCode = 404; res.end('not found'); }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2]) || 3000;
  createDevServer().listen(port, () => console.log(`Finanzake en http://localhost:${port}`));
}
