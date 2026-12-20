import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { createApplicationServer } from '../server/src/server.js';
const allowedOrigin = 'http://localhost:5174';
const receivedMessages = new WeakMap();
const messageWaiters = new WeakMap();
const startApplication = async (options = {}) => {
    const application = createApplicationServer({
        allowedOrigins: [allowedOrigin],
        ...options,
    });
    await new Promise((resolve, reject) => {
        application.httpServer.once('error', reject);
        application.httpServer.listen(0, '127.0.0.1', resolve);
    });
    const address = application.httpServer.address();
    return { ...application, url: `http://127.0.0.1:${address.port}` };
};
const connectWebSocket = async (url, origin = allowedOrigin) => {
    const webSocket = new WebSocket(`${url.replace('http:', 'ws:')}/ws`, {
        headers: { origin },
    });
    receivedMessages.set(webSocket, []);
    messageWaiters.set(webSocket, []);
    webSocket.on('message', (data, isBinary) => {
        const waiter = messageWaiters.get(webSocket)?.shift();
        if (waiter) {
            waiter([data, isBinary]);
            return;
        }
        receivedMessages.get(webSocket)?.push([data, isBinary]);
    });
    await once(webSocket, 'open');
    return webSocket;
};
const nextMessage = async (webSocket) => {
    const queuedMessage = receivedMessages.get(webSocket)?.shift();
    const [data, isBinary] = queuedMessage ?? await new Promise((resolve) => {
        messageWaiters.get(webSocket)?.push(resolve);
    });
    assert.equal(isBinary, false);
    const messageData = Buffer.isBuffer(data) ? data : Buffer.from(data);
    return JSON.parse(messageData.toString('utf8'));
};
const closeWebSocket = async (webSocket) => {
    if (webSocket.readyState === WebSocket.CLOSED) {
        return;
    }
    await new Promise((resolve) => {
        webSocket.once('close', () => resolve());
        webSocket.close();
    });
};
test('health endpoint remains available beside the WebSocket server', async (context) => {
    const application = await startApplication();
    context.after(() => application.close());
    const response = await fetch(`${application.url}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
});
test('WebSocket connections receive tick sync and ping refreshes server time', async (context) => {
    let serverTime = 31_250;
    const application = await startApplication({ now: () => serverTime });
    const webSocket = await connectWebSocket(application.url);
    context.after(async () => {
        await closeWebSocket(webSocket);
        await application.close();
    });
    assert.deepEqual(await nextMessage(webSocket), {
        type: 'tick_sync',
        serverTime: 31_250,
        nextBatchInMs: 28_750,
    });
    serverTime = 60_000;
    webSocket.send(JSON.stringify({ type: 'ping' }));
    assert.deepEqual(await nextMessage(webSocket), {
        type: 'tick_sync',
        serverTime: 60_000,
        nextBatchInMs: 30_000,
    });
});
test('malformed messages and invalid request text return protocol errors', async (context) => {
    const application = await startApplication();
    const webSocket = await connectWebSocket(application.url);
    context.after(async () => {
        await closeWebSocket(webSocket);
        await application.close();
    });
    await nextMessage(webSocket);
    webSocket.send('{invalid json');
    assert.deepEqual(await nextMessage(webSocket), {
        type: 'error',
        code: 'invalid_message',
    });
    webSocket.send(JSON.stringify({ type: 'join_requester', text: 'a'.repeat(101) }));
    assert.deepEqual(await nextMessage(webSocket), {
        type: 'error',
        code: 'invalid_request',
    });
    webSocket.send(JSON.stringify({ type: 'ping', unexpected: true }));
    assert.deepEqual(await nextMessage(webSocket), {
        type: 'error',
        code: 'invalid_message',
    });
});
test('unexpected origins are rejected before WebSocket upgrade', async (context) => {
    const application = await startApplication();
    context.after(() => application.close());
    const webSocket = new WebSocket(`${application.url.replace('http:', 'ws:')}/ws`, {
        headers: { origin: 'https://unexpected.example' },
    });
    const statusCode = await new Promise((resolve, reject) => {
        webSocket.once('unexpected-response', (_request, response) => {
            response.resume();
            resolve(response.statusCode ?? 0);
        });
        webSocket.once('error', reject);
    });
    assert.equal(statusCode, 403);
    webSocket.terminate();
});
test('payloads above the configured frame limit are closed', async (context) => {
    const application = await startApplication();
    const webSocket = await connectWebSocket(application.url);
    context.after(async () => {
        await closeWebSocket(webSocket);
        await application.close();
    });
    await nextMessage(webSocket);
    const closed = once(webSocket, 'close');
    webSocket.send(Buffer.alloc(16 * 1024 + 1));
    const [statusCode] = await closed;
    assert.equal(statusCode, 1009);
});
test('server sends WebSocket heartbeat frames', async (context) => {
    const application = await startApplication({ heartbeatIntervalMs: 20 });
    const webSocket = await connectWebSocket(application.url);
    context.after(async () => {
        await closeWebSocket(webSocket);
        await application.close();
    });
    await nextMessage(webSocket);
    const [heartbeatPayload] = await once(webSocket, 'ping');
    assert.equal(heartbeatPayload.length, 0);
});
