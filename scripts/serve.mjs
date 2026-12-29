import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/transactions.csv', ['transactions.csv', 'text/csv; charset=utf-8']],
  ['/results.csv', ['results.csv', 'text/csv; charset=utf-8']],
  ['/src/styles.css', ['src/styles.css', 'text/css; charset=utf-8']],
  ...['app', 'csv', 'analysis', 'graph'].map(name => [
    `/src/${name}.mjs`, [`src/${name}.mjs`, 'text/javascript; charset=utf-8']
  ])
]);
const port = Number(process.env.PORT ?? 4173);
const server = createServer(async (request, response) => {
  const route = request.url?.split('?')[0];
  const file = files.get(route);
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (!file) {
    response.writeHead(404).end();
    return;
  }
  try {
    const data = await readFile(new URL('../' + file[0], import.meta.url));
    response.writeHead(200, {
      'Content-Type': file[1],
      'Content-Length': data.length,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache'
    });
    response.end(request.method === 'HEAD' ? undefined : data);
  } catch {
    response.writeHead(500).end('Файл приложения недоступен.');
  }
});
server.listen(port, '127.0.0.1', () => console.log(`TRACE Lite · http://127.0.0.1:${server.address().port}`));
