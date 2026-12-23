import { createServer } from 'node:http';
import { HEARTBEAT_INTERVAL_MS, MAX_IMAGE_FRAME_BYTES } from '../../shared/src/protocol.js';
import { WebSocket, WebSocketServer } from 'ws';
import { Matchmaker } from './matchmaker.js';
import { decodeText, isValidImageFrame, toBuffer, validateClientMessage, } from './message-validation.js';
import { rejectUpgrade } from './server-types.js';
const DEVELOPMENT_ORIGINS = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5174',
    'http://127.0.0.1:5174',
];
const defaultLogger = (level, event) => {
    console[level](JSON.stringify({ event }));
};
const getConfiguredOrigins = () => {
    const configuredOrigins = process.env.ALLOWED_ORIGINS
        ?.split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);
    if (configuredOrigins?.length)
        return configuredOrigins;
    if (process.env.NODE_ENV === 'production') {
        throw new Error('ALLOWED_ORIGINS must be configured in production');
    }
    return DEVELOPMENT_ORIGINS;
};
export const createApplicationServer = (options = {}) => {
    const allowedOrigins = new Set(options.allowedOrigins ?? getConfiguredOrigins());
    const heartbeatIntervalMs = options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
    const now = options.now ?? Date.now;
    const logger = options.logger ?? defaultLogger;
    const matchmaker = new Matchmaker({
        now,
        batchIntervalMs: options.batchIntervalMs,
        matchDurationMs: options.matchDurationMs,
        logger: (event) => logger('info', event),
    });
    if (heartbeatIntervalMs <= 0) {
        throw new Error('heartbeatIntervalMs must be greater than zero');
    }
    const httpServer = createServer((request, response) => {
        const requestPath = new URL(request.url ?? '/', 'http://localhost').pathname;
        if (request.method === 'GET' && requestPath === '/health') {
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
    const webSocketServer = new WebSocketServer({
        maxPayload: MAX_IMAGE_FRAME_BYTES,
        noServer: true,
    });
    const sendMessage = (socket, message) => {
        if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(message), (error) => {
                if (error)
                    logger('warn', 'websocket_send_failed');
            });
        }
    };
    const sendTickSync = (socket) => {
        sendMessage(socket, {
            type: 'tick_sync',
            serverTime: now(),
            nextBatchInMs: matchmaker.getNextBatchInMs(),
        });
    };
    httpServer.on('upgrade', (request, socket, head) => {
        let requestPath;
        try {
            requestPath = new URL(request.url ?? '/', 'http://localhost').pathname;
        }
        catch {
            rejectUpgrade(socket, 400);
            logger('warn', 'invalid_upgrade_url');
            return;
        }
        if (requestPath !== '/ws') {
            rejectUpgrade(socket, 404);
            logger('warn', 'websocket_path_not_found');
            return;
        }
        const origin = request.headers.origin;
        if (typeof origin !== 'string' || !allowedOrigins.has(origin)) {
            rejectUpgrade(socket, 403);
            logger('warn', 'websocket_origin_rejected');
            return;
        }
        webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
            webSocketServer.emit('connection', webSocket, request);
        });
    });
    webSocketServer.on('connection', (webSocket) => {
        const aliveSocket = webSocket;
        aliveSocket.isAlive = true;
        const peer = {
            isOpen: () => aliveSocket.readyState === WebSocket.OPEN,
            send: (message) => sendMessage(aliveSocket, message),
            sendBinary: (frame, callback) => {
                if (aliveSocket.readyState === WebSocket.OPEN) {
                    aliveSocket.send(frame, { binary: true }, (error) => {
                        if (error)
                            logger('warn', 'websocket_image_relay_failed');
                        callback(error ?? undefined);
                    });
                    return;
                }
                callback(new Error('WebSocket is not open'));
            },
        };
        aliveSocket.on('pong', () => {
            aliveSocket.isAlive = true;
        });
        aliveSocket.on('message', (data, isBinary) => {
            if (isBinary) {
                const frame = toBuffer(data);
                if (!isValidImageFrame(frame)) {
                    logger('warn', 'invalid_image_frame');
                    sendMessage(aliveSocket, { type: 'error', code: 'invalid_message' });
                    return;
                }
                if (!matchmaker.deliver(peer, frame)) {
                    sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                }
                return;
            }
            let payload;
            try {
                payload = JSON.parse(decodeText(data));
            }
            catch {
                logger('warn', 'invalid_json_message');
                sendMessage(aliveSocket, { type: 'error', code: 'invalid_message' });
                return;
            }
            const validation = validateClientMessage(payload);
            if ('error' in validation) {
                logger('warn', validation.error);
                sendMessage(aliveSocket, { type: 'error', code: validation.error });
                return;
            }
            const message = validation.message;
            switch (message.type) {
                case 'join_requester':
                    if (!matchmaker.joinRequester(peer, message.text))
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    break;
                case 'update_requester':
                    if (!matchmaker.updateRequester(peer, message.text))
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    break;
                case 'join_painter':
                    if (!matchmaker.joinPainter(peer))
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    break;
                case 'leave_queue':
                    if (!matchmaker.leaveQueue(peer))
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    break;
                case 'ping':
                    sendTickSync(aliveSocket);
                    break;
                case 'rtc_signal':
                    if (!matchmaker.relaySignal(peer, message.matchId, message.signal))
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    break;
                case 'request_relay':
                    if (!matchmaker.requestRelay(peer, message.matchId))
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    break;
                case 'begin_p2p_delivery':
                    if (!matchmaker.beginP2PDelivery(peer, message.matchId))
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    break;
                case 'cancel_p2p_delivery':
                    if (!matchmaker.cancelP2PDelivery(peer, message.matchId))
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    break;
                case 'p2p_delivery_received':
                    if (!matchmaker.confirmP2PDelivery(peer, message.matchId))
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    break;
            }
        });
        aliveSocket.on('close', () => {
            matchmaker.disconnect(peer);
            logger('info', 'websocket_disconnected');
        });
        aliveSocket.on('error', () => logger('warn', 'websocket_connection_error'));
        logger('info', 'websocket_connected');
        sendTickSync(aliveSocket);
    });
    webSocketServer.on('error', () => logger('error', 'websocket_server_error'));
    const heartbeatTimer = setInterval(() => {
        for (const webSocket of webSocketServer.clients) {
            const aliveSocket = webSocket;
            if (aliveSocket.readyState !== WebSocket.OPEN)
                continue;
            if (!aliveSocket.isAlive) {
                logger('warn', 'websocket_heartbeat_timeout');
                aliveSocket.terminate();
                continue;
            }
            aliveSocket.isAlive = false;
            aliveSocket.ping();
        }
    }, heartbeatIntervalMs);
    heartbeatTimer.unref();
    const close = async () => {
        clearInterval(heartbeatTimer);
        matchmaker.close();
        for (const webSocket of webSocketServer.clients)
            webSocket.terminate();
        await new Promise((resolve, reject) => {
            if (!httpServer.listening) {
                resolve();
                return;
            }
            httpServer.close((error) => {
                if (error)
                    reject(error);
                else
                    resolve();
            });
        });
    };
    return { httpServer, close };
};
