import { createServer } from 'node:http';
const port = Number(process.env.PORT ?? 3000);
const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/health') {
        response.writeHead(200, {
            'cache-control': 'no-store',
            'content-type': 'application/json; charset=utf-8',
        });
        response.end(JSON.stringify({ status: 'ok' }));
        return;
    }
    response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ error: 'not_found' }));
});
server.listen(port, '0.0.0.0', () => {
    console.info(`HTTP server listening on port ${port}`);
});
