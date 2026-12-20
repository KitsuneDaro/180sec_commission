import { createServer } from 'node:http';
import { HEARTBEAT_INTERVAL_MS, MAX_IMAGE_FRAME_BYTES, REQUEST_TEXT_MAX_LENGTH, } from '../../shared/src/protocol.js';
import { WebSocket, WebSocketServer } from 'ws';
import { Matchmaker } from './matchmaker.js';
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
    if (configuredOrigins?.length) {
        return configuredOrigins;
    }
    if (process.env.NODE_ENV === 'production') {
        throw new Error('ALLOWED_ORIGINS must be configured in production');
    }
    return DEVELOPMENT_ORIGINS;
};
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasExactKeys = (value, expectedKeys) => Object.keys(value).length === expectedKeys.length &&
    expectedKeys.every((key) => Object.hasOwn(value, key));
const decodeText = (data) => {
    if (Buffer.isBuffer(data)) {
        return data.toString('utf8');
    }
    if (data instanceof ArrayBuffer) {
        return Buffer.from(data).toString('utf8');
    }
    return Buffer.concat(data).toString('utf8');
};
const validateClientMessage = (value) => {
    if (!isRecord(value) || typeof value.type !== 'string') {
        return { error: 'invalid_message' };
    }
    switch (value.type) {
        case 'join_requester': {
            if (!hasExactKeys(value, ['type', 'text']) || typeof value.text !== 'string') {
                return { error: 'invalid_message' };
            }
            if (value.text.trim().length === 0 ||
                Array.from(value.text).length > REQUEST_TEXT_MAX_LENGTH) {
                return { error: 'invalid_request' };
            }
            return { message: { type: 'join_requester', text: value.text } };
        }
        case 'join_painter':
        case 'leave_queue':
        case 'ping':
            if (!hasExactKeys(value, ['type'])) {
                return { error: 'invalid_message' };
            }
            return { message: { type: value.type } };
        default:
            return { error: 'invalid_message' };
    }
};
const rejectUpgrade = (socket, statusCode) => {
    const statusText = {
        400: 'Bad Request',
        403: 'Forbidden',
        404: 'Not Found',
    }[statusCode];
    socket.end(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\n\r\n`);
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
                if (error) {
                    logger('warn', 'websocket_send_failed');
                }
            });
        }
    };
    const sendTickSync = (socket) => {
        const serverTime = now();
        sendMessage(socket, {
            type: 'tick_sync',
            serverTime,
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
        };
        aliveSocket.on('pong', () => {
            aliveSocket.isAlive = true;
        });
        aliveSocket.on('message', (data, isBinary) => {
            if (isBinary) {
                logger('warn', 'binary_message_before_delivery_phase');
                sendMessage(aliveSocket, { type: 'error', code: 'invalid_message' });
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
            switch (validation.message.type) {
                case 'join_requester':
                    if (!matchmaker.joinRequester(peer, validation.message.text)) {
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    }
                    break;
                case 'join_painter':
                    if (!matchmaker.joinPainter(peer)) {
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    }
                    break;
                case 'leave_queue':
                    if (!matchmaker.leaveQueue(peer)) {
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    }
                    break;
                case 'ping':
                    sendTickSync(aliveSocket);
                    break;
            }
        });
        aliveSocket.on('close', () => {
            matchmaker.disconnect(peer);
            logger('info', 'websocket_disconnected');
        });
        aliveSocket.on('error', () => {
            logger('warn', 'websocket_connection_error');
        });
        logger('info', 'websocket_connected');
        sendTickSync(aliveSocket);
    });
    webSocketServer.on('error', () => {
        logger('error', 'websocket_server_error');
    });
    const heartbeatTimer = setInterval(() => {
        for (const webSocket of webSocketServer.clients) {
            const aliveSocket = webSocket;
            if (aliveSocket.readyState !== WebSocket.OPEN) {
                continue;
            }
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
        for (const webSocket of webSocketServer.clients) {
            webSocket.terminate();
        }
        await new Promise((resolve, reject) => {
            if (!httpServer.listening) {
                resolve();
                return;
            }
            httpServer.close((error) => {
                if (error) {
                    reject(error);
                    return;
                }
                resolve();
            });
        });
    };
    return { httpServer, close };
};
