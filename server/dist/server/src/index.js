import { createApplicationServer } from './server.js';
const port = Number(process.env.PORT ?? 3000);
const { httpServer } = createApplicationServer();
httpServer.listen(port, '0.0.0.0', () => {
    console.info(JSON.stringify({ event: 'server_listening', port }));
});
