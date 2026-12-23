import { createServer } from 'node:http';
import { HEARTBEAT_INTERVAL_MS, IMAGE_ENCODING, IMAGE_HEADER_BYTES, IMAGE_PROTOCOL_VERSION, MAX_IMAGE_FRAME_BYTES, RAW_IMAGE_BYTES, REQUEST_TEXT_MAX_LENGTH, } from '../../shared/src/protocol.js';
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
const isValidMatchId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 128;
const isRtcSignal = (value) => {
    if (!isRecord(value) || typeof value.type !== 'string') {
        return false;
    }
    if (value.type === 'offer' || value.type === 'answer') {
        return hasExactKeys(value, ['type', 'sdp']) &&
            typeof value.sdp === 'string' &&
            value.sdp.length > 0 &&
            value.sdp.length <= 24_000;
    }
    if (value.type !== 'ice_candidate') {
        return false;
    }
    const keys = Object.hasOwn(value, 'usernameFragment')
        ? ['type', 'candidate', 'sdpMid', 'sdpMLineIndex', 'usernameFragment']
        : ['type', 'candidate', 'sdpMid', 'sdpMLineIndex'];
    return hasExactKeys(value, keys) &&
        typeof value.candidate === 'string' &&
        value.candidate.length > 0 &&
        value.candidate.length <= 2_048 &&
        ((typeof value.sdpMid === 'string' && value.sdpMid.length <= 256) ||
            value.sdpMid === null) &&
        (value.sdpMLineIndex === null ||
            (typeof value.sdpMLineIndex === 'number' &&
                Number.isSafeInteger(value.sdpMLineIndex) &&
                value.sdpMLineIndex >= 0)) &&
        (!Object.hasOwn(value, 'usernameFragment') ||
            (typeof value.usernameFragment === 'string' && value.usernameFragment.length <= 256) ||
            value.usernameFragment === null);
};
const decodeText = (data) => {
    if (Buffer.isBuffer(data)) {
        return data.toString('utf8');
    }
    if (data instanceof ArrayBuffer) {
        return Buffer.from(data).toString('utf8');
    }
    return Buffer.concat(data).toString('utf8');
};
const toBuffer = (data) => {
    if (Buffer.isBuffer(data)) {
        return data;
    }
    if (data instanceof ArrayBuffer) {
        return Buffer.from(data);
    }
    return Buffer.concat(data);
};
const isValidImageFrame = (frame) => {
    if (frame.length < IMAGE_HEADER_BYTES ||
        frame.length > MAX_IMAGE_FRAME_BYTES ||
        frame[0] !== IMAGE_PROTOCOL_VERSION) {
        return false;
    }
    const encoding = frame[1];
    const payload = frame.subarray(IMAGE_HEADER_BYTES);
    if (encoding === IMAGE_ENCODING.raw) {
        return payload.length === RAW_IMAGE_BYTES;
    }
    if (encoding !== IMAGE_ENCODING.rle || payload.length === 0 || payload.length % 2 !== 0) {
        return false;
    }
    let decodedLength = 0;
    for (let index = 0; index < payload.length; index += 2) {
        const runLength = payload[index];
        if (runLength === undefined || runLength === 0) {
            return false;
        }
        decodedLength += runLength;
    }
    return decodedLength === RAW_IMAGE_BYTES;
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
        case 'rtc_signal':
            if (!hasExactKeys(value, ['type', 'matchId', 'signal']) ||
                !isValidMatchId(value.matchId) ||
                !isRtcSignal(value.signal)) {
                return { error: 'invalid_message' };
            }
            return {
                message: {
                    type: 'rtc_signal',
                    matchId: value.matchId,
                    signal: value.signal,
                },
            };
        case 'request_relay':
        case 'begin_p2p_delivery':
        case 'cancel_p2p_delivery':
        case 'p2p_delivery_received':
            if (!hasExactKeys(value, ['type', 'matchId']) || !isValidMatchId(value.matchId)) {
                return { error: 'invalid_message' };
            }
            return {
                message: {
                    type: value.type,
                    matchId: value.matchId,
                },
            };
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
            sendBinary: (frame, callback) => {
                if (aliveSocket.readyState === WebSocket.OPEN) {
                    aliveSocket.send(frame, { binary: true }, (error) => {
                        if (error) {
                            logger('warn', 'websocket_image_relay_failed');
                        }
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
                case 'rtc_signal':
                    if (!matchmaker.relaySignal(peer, validation.message.matchId, validation.message.signal)) {
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    }
                    break;
                case 'request_relay':
                    if (!matchmaker.requestRelay(peer, validation.message.matchId)) {
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    }
                    break;
                case 'begin_p2p_delivery':
                    if (!matchmaker.beginP2PDelivery(peer, validation.message.matchId)) {
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    }
                    break;
                case 'cancel_p2p_delivery':
                    if (!matchmaker.cancelP2PDelivery(peer, validation.message.matchId)) {
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    }
                    break;
                case 'p2p_delivery_received':
                    if (!matchmaker.confirmP2PDelivery(peer, validation.message.matchId)) {
                        sendMessage(aliveSocket, { type: 'error', code: 'invalid_state' });
                    }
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
