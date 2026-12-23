import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { getTimeToNextBatch } from '../server/src/matchmaker.js';
import { createApplicationServer } from '../server/src/server.js';
import { IMAGE_ENCODING, IMAGE_HEADER_BYTES, IMAGE_PROTOCOL_VERSION, MAX_IMAGE_FRAME_BYTES, RAW_IMAGE_BYTES, } from '../shared/src/protocol.js';
const allowedOrigin = 'http://localhost:5174';
const EVENT_TIMEOUT_MS = 10_000;
const receivedMessages = new WeakMap();
const messageWaiters = new WeakMap();
const withTimeout = async (promise, phase) => {
    let timeoutId;
    const timeoutPromise = new Promise((_resolve, reject) => {
        timeoutId = setTimeout(() => reject(new Error(`Timed out waiting for ${phase}`)), EVENT_TIMEOUT_MS);
    });
    try {
        return await Promise.race([promise, timeoutPromise]);
    }
    finally {
        clearTimeout(timeoutId);
    }
};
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
    await withTimeout(once(webSocket, 'open'), 'WebSocket open');
    return webSocket;
};
const nextFrame = async (webSocket, phase = 'WebSocket frame') => {
    const queuedMessage = receivedMessages.get(webSocket)?.shift();
    const messagePromise = queuedMessage
        ? Promise.resolve(queuedMessage)
        : new Promise((resolve) => {
            messageWaiters.get(webSocket)?.push(resolve);
        });
    return await withTimeout(messagePromise, phase);
};
const nextMessage = async (webSocket, phase = 'WebSocket message') => {
    const [data, isBinary] = await nextFrame(webSocket, phase);
    assert.equal(isBinary, false);
    const messageData = Buffer.isBuffer(data) ? data : Buffer.from(data);
    return JSON.parse(messageData.toString('utf8'));
};
const nextMessageOfType = async (webSocket, type, phase = type) => {
    for (;;) {
        const message = await nextMessage(webSocket, phase);
        if (message.type === type) {
            return message;
        }
        if (message.type === 'error') {
            throw new Error(`Unexpected server error: ${String(message.code)}`);
        }
    }
};
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const closeWebSocket = async (webSocket) => {
    if (webSocket.readyState === WebSocket.CLOSED) {
        return;
    }
    await withTimeout(new Promise((resolve) => {
        webSocket.once('close', () => resolve());
        webSocket.close();
    }), 'WebSocket close');
};
test('batch schedule aligns exactly to 30-second server-time boundaries', () => {
    assert.equal(getTimeToNextBatch(0), 30_000);
    assert.equal(getTimeToNextBatch(30_000), 30_000);
    assert.equal(getTimeToNextBatch(29_999), 1);
    assert.equal(getTimeToNextBatch(31_250), 28_750);
});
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
    assert.deepEqual(await nextMessage(webSocket, 'initial tick_sync'), {
        type: 'tick_sync',
        serverTime: 31_250,
        nextBatchInMs: 28_750,
    });
    serverTime = 60_000;
    webSocket.send(JSON.stringify({ type: 'ping' }));
    assert.deepEqual(await nextMessage(webSocket, 'tick_sync after ping'), {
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
    webSocket.send(JSON.stringify({
        type: 'rtc_signal',
        matchId: 'match-1',
        signal: { type: 'offer', sdp: 'x'.repeat(24_001) },
    }));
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
    webSocket.send(Buffer.alloc(MAX_IMAGE_FRAME_BYTES + 1));
    const [statusCode] = await closed;
    assert.equal(statusCode, 1009);
});
test('painter image is relayed to the requester and both peers are released', async (context) => {
    const application = await startApplication({
        now: () => 1,
        batchIntervalMs: 100,
        matchDurationMs: 5_000,
    });
    const requester = await connectWebSocket(application.url);
    const painter = await connectWebSocket(application.url);
    context.after(async () => {
        await closeWebSocket(requester);
        await closeWebSocket(painter);
        await application.close();
    });
    await nextMessage(requester);
    await nextMessage(painter);
    requester.send(JSON.stringify({ type: 'join_requester', text: 'draw something' }));
    painter.send(JSON.stringify({ type: 'join_painter' }));
    const [requesterMatch, painterMatch] = await Promise.all([
        nextMessageOfType(requester, 'matched'),
        nextMessageOfType(painter, 'matched'),
    ]);
    assert.equal(requesterMatch.matchId, painterMatch.matchId);
    painter.send(JSON.stringify({
        type: 'begin_p2p_delivery',
        matchId: painterMatch.matchId,
    }));
    assert.deepEqual(await nextMessageOfType(painter, 'p2p_delivery_ready'), {
        type: 'p2p_delivery_ready',
        matchId: painterMatch.matchId,
    });
    painter.send(JSON.stringify({
        type: 'cancel_p2p_delivery',
        matchId: painterMatch.matchId,
    }));
    assert.deepEqual(await nextMessageOfType(painter, 'p2p_delivery_cancelled'), {
        type: 'p2p_delivery_cancelled',
        matchId: painterMatch.matchId,
    });
    painter.send(JSON.stringify({
        type: 'request_relay',
        matchId: painterMatch.matchId,
    }));
    const [requesterFallback, painterFallback] = await Promise.all([
        nextMessageOfType(requester, 'relay_fallback'),
        nextMessageOfType(painter, 'relay_fallback'),
    ]);
    assert.equal(requesterFallback.matchId, requesterMatch.matchId);
    assert.equal(painterFallback.matchId, painterMatch.matchId);
    const imageFrame = Buffer.alloc(IMAGE_HEADER_BYTES + RAW_IMAGE_BYTES);
    imageFrame[0] = IMAGE_PROTOCOL_VERSION;
    imageFrame[1] = IMAGE_ENCODING.raw;
    imageFrame.fill(0x5a, IMAGE_HEADER_BYTES);
    painter.send(imageFrame);
    const relayedFrame = await nextFrame(requester, 'relayed binary image');
    assert.equal(relayedFrame[1], true);
    assert.deepEqual(Buffer.isBuffer(relayedFrame[0])
        ? relayedFrame[0]
        : Buffer.from(relayedFrame[0]), imageFrame);
    await wait(20);
    const readQueuedControl = (peer) => (receivedMessages.get(peer) ?? [])
        .filter(([, isBinary]) => !isBinary)
        .map(([data]) => JSON.parse(Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data).toString('utf8')));
    assert.ok(readQueuedControl(requester).some((message) => message.type === 'delivered' && message.matchId === requesterMatch.matchId));
    assert.ok(readQueuedControl(painter).some((message) => message.type === 'delivered' && message.matchId === painterMatch.matchId));
    receivedMessages.get(requester)?.splice(0);
    receivedMessages.get(painter)?.splice(0);
    painter.send(imageFrame);
    assert.deepEqual(await nextMessage(painter, 'duplicate delivery rejected'), {
        type: 'error',
        code: 'invalid_state',
    });
});
test('WebRTC signaling is scoped to the match and P2P delivery releases both peers', async (context) => {
    const application = await startApplication({
        now: () => 1,
        batchIntervalMs: 100,
        matchDurationMs: 5_000,
    });
    const requester = await connectWebSocket(application.url);
    const painter = await connectWebSocket(application.url);
    context.after(async () => {
        await closeWebSocket(requester);
        await closeWebSocket(painter);
        await application.close();
    });
    await nextMessage(requester);
    await nextMessage(painter);
    requester.send(JSON.stringify({ type: 'join_requester', text: 'draw something' }));
    painter.send(JSON.stringify({ type: 'join_painter' }));
    const [requesterMatch, painterMatch] = await Promise.all([
        nextMessageOfType(requester, 'matched'),
        nextMessageOfType(painter, 'matched'),
    ]);
    const offer = { type: 'offer', sdp: 'v=0\r\n' };
    painter.send(JSON.stringify({
        type: 'rtc_signal',
        matchId: painterMatch.matchId,
        signal: offer,
    }));
    assert.deepEqual(await nextMessageOfType(requester, 'rtc_signal'), {
        type: 'rtc_signal',
        matchId: requesterMatch.matchId,
        from: 'painter',
        signal: offer,
    });
    painter.send(JSON.stringify({
        type: 'begin_p2p_delivery',
        matchId: painterMatch.matchId,
    }));
    assert.deepEqual(await nextMessageOfType(painter, 'p2p_delivery_ready'), {
        type: 'p2p_delivery_ready',
        matchId: painterMatch.matchId,
    });
    painter.send(JSON.stringify({
        type: 'request_relay',
        matchId: painterMatch.matchId,
    }));
    assert.deepEqual(await nextMessage(painter), {
        type: 'error',
        code: 'invalid_state',
    });
    requester.send(JSON.stringify({
        type: 'p2p_delivery_received',
        matchId: requesterMatch.matchId,
    }));
    const [requesterDelivered, painterDelivered] = await Promise.all([
        nextMessageOfType(requester, 'delivered'),
        nextMessageOfType(painter, 'delivered'),
    ]);
    assert.equal(requesterDelivered.matchId, requesterMatch.matchId);
    assert.equal(painterDelivered.matchId, painterMatch.matchId);
});
test('malformed binary image frames are rejected without terminating the connection', async (context) => {
    const application = await startApplication();
    const webSocket = await connectWebSocket(application.url);
    context.after(async () => {
        await closeWebSocket(webSocket);
        await application.close();
    });
    await nextMessage(webSocket);
    const invalidFrame = Buffer.from([IMAGE_PROTOCOL_VERSION, IMAGE_ENCODING.raw, 0]);
    webSocket.send(invalidFrame);
    assert.deepEqual(await nextMessage(webSocket), {
        type: 'error',
        code: 'invalid_message',
    });
    webSocket.send(JSON.stringify({ type: 'ping' }));
    assert.equal((await nextMessage(webSocket)).type, 'tick_sync');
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
test('requesters and painters are matched once with role-specific payloads', async (context) => {
    const application = await startApplication({
        now: () => 1,
        batchIntervalMs: 100,
        matchDurationMs: 5_000,
    });
    const requester = await connectWebSocket(application.url);
    const painter = await connectWebSocket(application.url);
    context.after(async () => {
        await closeWebSocket(requester);
        await closeWebSocket(painter);
        await application.close();
    });
    await nextMessage(requester, 'requester initial tick_sync');
    await nextMessage(painter, 'painter initial tick_sync');
    requester.send(JSON.stringify({ type: 'join_requester', text: 'ねこを描いてください' }));
    requester.send(JSON.stringify({ type: 'join_requester', text: 'duplicate' }));
    assert.deepEqual(await nextMessage(requester, 'duplicate queue error'), {
        type: 'error',
        code: 'invalid_state',
    });
    painter.send(JSON.stringify({ type: 'join_painter' }));
    const [requesterMatch, painterMatch] = await Promise.all([
        nextMessageOfType(requester, 'matched', 'requester match'),
        nextMessageOfType(painter, 'matched', 'painter match'),
    ]);
    assert.equal(requesterMatch.role, 'requester');
    assert.equal(Object.hasOwn(requesterMatch, 'text'), false);
    assert.equal(painterMatch.role, 'painter');
    assert.equal(painterMatch.text, 'ねこを描いてください');
    assert.equal(requesterMatch.matchId, painterMatch.matchId);
    assert.equal(requesterMatch.endsAt, painterMatch.endsAt);
    assert.equal(requesterMatch.endsAt, 5_001);
});
test('leaving the queue removes a requester before the next batch', async (context) => {
    const application = await startApplication({
        now: () => 1,
        batchIntervalMs: 500,
        matchDurationMs: 5_000,
    });
    const cancelledRequester = await connectWebSocket(application.url);
    const painter = await connectWebSocket(application.url);
    context.after(async () => {
        await closeWebSocket(cancelledRequester);
        await closeWebSocket(painter);
        await application.close();
    });
    await nextMessage(cancelledRequester);
    await nextMessage(painter);
    cancelledRequester.send(JSON.stringify({ type: 'join_requester', text: 'cancel this' }));
    cancelledRequester.send(JSON.stringify({ type: 'leave_queue' }));
    painter.send(JSON.stringify({ type: 'join_painter' }));
    await wait(550);
    assert.equal(receivedMessages.get(cancelledRequester)?.some(([data]) => JSON.parse(Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data).toString('utf8')).type === 'matched'), false);
    assert.equal(receivedMessages.get(painter)?.some(([data]) => JSON.parse(Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data).toString('utf8')).type === 'matched'), false);
    const nextRequester = await connectWebSocket(application.url);
    context.after(() => closeWebSocket(nextRequester));
    await nextMessage(nextRequester);
    nextRequester.send(JSON.stringify({ type: 'join_requester', text: 'new request' }));
    const [requesterMatch, painterMatch] = await Promise.all([
        nextMessageOfType(nextRequester, 'matched', 'next requester match'),
        nextMessageOfType(painter, 'matched', 'waiting painter match'),
    ]);
    assert.equal(requesterMatch.matchId, painterMatch.matchId);
    assert.equal(painterMatch.text, 'new request');
});
test('disconnecting a matched peer releases the other peer for a new match', async (context) => {
    const application = await startApplication({
        now: () => 1,
        batchIntervalMs: 100,
        matchDurationMs: 5_000,
    });
    const requester = await connectWebSocket(application.url);
    const disconnectedPainter = await connectWebSocket(application.url);
    context.after(async () => {
        await closeWebSocket(requester);
        await closeWebSocket(disconnectedPainter);
        await application.close();
    });
    await nextMessage(requester);
    await nextMessage(disconnectedPainter);
    requester.send(JSON.stringify({ type: 'join_requester', text: 'first request' }));
    disconnectedPainter.send(JSON.stringify({ type: 'join_painter' }));
    const [requesterMatch] = await Promise.all([
        nextMessageOfType(requester, 'matched', 'first requester match'),
        nextMessageOfType(disconnectedPainter, 'matched', 'first painter match'),
    ]);
    disconnectedPainter.close();
    assert.deepEqual(await nextMessageOfType(requester, 'peer_disconnected'), {
        type: 'peer_disconnected',
        matchId: requesterMatch.matchId,
    });
    const nextPainter = await connectWebSocket(application.url);
    context.after(() => closeWebSocket(nextPainter));
    await nextMessage(nextPainter);
    requester.send(JSON.stringify({ type: 'join_requester', text: 'second request' }));
    nextPainter.send(JSON.stringify({ type: 'join_painter' }));
    const [nextRequesterMatch, nextPainterMatch] = await Promise.all([
        nextMessageOfType(requester, 'matched', 'second requester match'),
        nextMessageOfType(nextPainter, 'matched', 'second painter match'),
    ]);
    assert.notEqual(nextRequesterMatch.matchId, requesterMatch.matchId);
    assert.equal(nextRequesterMatch.matchId, nextPainterMatch.matchId);
});
test('multiple pairs stay isolated when painters disconnect simultaneously', async (context) => {
    const application = await startApplication({
        now: () => 1,
        batchIntervalMs: 100,
        matchDurationMs: 5_000,
    });
    const requesters = await Promise.all([
        connectWebSocket(application.url),
        connectWebSocket(application.url),
    ]);
    const painters = await Promise.all([
        connectWebSocket(application.url),
        connectWebSocket(application.url),
    ]);
    const nextPainters = [];
    context.after(async () => {
        await Promise.all([...requesters, ...painters, ...nextPainters].map(closeWebSocket));
        await application.close();
    });
    for (const peer of [...requesters, ...painters]) {
        await nextMessage(peer);
    }
    requesters.forEach((requester, index) => {
        requester.send(JSON.stringify({ type: 'join_requester', text: `request-${index}` }));
    });
    painters.forEach((painter) => painter.send(JSON.stringify({ type: 'join_painter' })));
    const requesterMatches = await Promise.all(requesters.map((requester) => nextMessageOfType(requester, 'matched')));
    const painterMatches = await Promise.all(painters.map((painter) => nextMessageOfType(painter, 'matched')));
    const requesterMatchIds = requesterMatches.map((message) => message.matchId);
    const painterMatchIds = painterMatches.map((message) => message.matchId);
    assert.equal(new Set(requesterMatchIds).size, 2);
    assert.deepEqual(new Set(painterMatchIds), new Set(requesterMatchIds));
    const requestTextByMatch = new Map(requesterMatches.map((message, index) => [message.matchId, `request-${index}`]));
    for (const painterMatch of painterMatches) {
        assert.equal(painterMatch.text, requestTextByMatch.get(painterMatch.matchId));
    }
    await Promise.all(painters.map(closeWebSocket));
    const disconnectMessages = await Promise.all(requesters.map((requester) => nextMessageOfType(requester, 'peer_disconnected')));
    assert.deepEqual(new Set(disconnectMessages.map((message) => message.matchId)), new Set(requesterMatchIds));
    nextPainters.push(await connectWebSocket(application.url), await connectWebSocket(application.url));
    for (const painter of nextPainters) {
        await nextMessage(painter);
        painter.send(JSON.stringify({ type: 'join_painter' }));
    }
    requesters.forEach((requester, index) => {
        requester.send(JSON.stringify({ type: 'join_requester', text: `retry-${index}` }));
    });
    const retriedRequesterMatches = await Promise.all(requesters.map((requester) => nextMessageOfType(requester, 'matched')));
    const retriedPainterMatches = await Promise.all(nextPainters.map((painter) => nextMessageOfType(painter, 'matched')));
    assert.deepEqual(new Set(retriedRequesterMatches.map((message) => message.matchId)), new Set(retriedPainterMatches.map((message) => message.matchId)));
});
test('match timeout notifies both peers and releases the match', async (context) => {
    const application = await startApplication({
        now: () => 1,
        batchIntervalMs: 100,
        matchDurationMs: 80,
    });
    const requester = await connectWebSocket(application.url);
    const painter = await connectWebSocket(application.url);
    context.after(async () => {
        await closeWebSocket(requester);
        await closeWebSocket(painter);
        await application.close();
    });
    await nextMessage(requester);
    await nextMessage(painter);
    requester.send(JSON.stringify({ type: 'join_requester', text: 'timeout request' }));
    painter.send(JSON.stringify({ type: 'join_painter' }));
    const [requesterMatch, painterMatch] = await Promise.all([
        nextMessageOfType(requester, 'matched', 'timeout requester match'),
        nextMessageOfType(painter, 'matched', 'timeout painter match'),
    ]);
    assert.equal(requesterMatch.matchId, painterMatch.matchId);
    const [requesterTimeout, painterTimeout] = await Promise.all([
        nextMessageOfType(requester, 'match_timeout', 'requester match timeout'),
        nextMessageOfType(painter, 'match_timeout', 'painter match timeout'),
    ]);
    assert.equal(requesterTimeout.matchId, requesterMatch.matchId);
    assert.equal(painterTimeout.matchId, requesterMatch.matchId);
});
