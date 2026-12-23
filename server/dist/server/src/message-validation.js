import { IMAGE_ENCODING, IMAGE_HEADER_BYTES, IMAGE_PROTOCOL_VERSION, MAX_IMAGE_FRAME_BYTES, RAW_IMAGE_BYTES, REQUEST_TEXT_MAX_LENGTH, } from '../../shared/src/protocol.js';
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasExactKeys = (value, expectedKeys) => Object.keys(value).length === expectedKeys.length &&
    expectedKeys.every((key) => Object.hasOwn(value, key));
const isValidMatchId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 128;
export const isRtcSignal = (value) => {
    if (!isRecord(value) || typeof value.type !== 'string')
        return false;
    if (value.type === 'offer' || value.type === 'answer') {
        return hasExactKeys(value, ['type', 'sdp']) &&
            typeof value.sdp === 'string' &&
            value.sdp.length > 0 &&
            value.sdp.length <= 24_000;
    }
    if (value.type !== 'ice_candidate')
        return false;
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
export const decodeText = (data) => {
    if (Buffer.isBuffer(data))
        return data.toString('utf8');
    if (data instanceof ArrayBuffer)
        return Buffer.from(data).toString('utf8');
    return Buffer.concat(data).toString('utf8');
};
export const toBuffer = (data) => {
    if (Buffer.isBuffer(data))
        return data;
    if (data instanceof ArrayBuffer)
        return Buffer.from(data);
    return Buffer.concat(data);
};
export const isValidImageFrame = (frame) => {
    if (frame.length < IMAGE_HEADER_BYTES ||
        frame.length > MAX_IMAGE_FRAME_BYTES ||
        frame[0] !== IMAGE_PROTOCOL_VERSION)
        return false;
    const encoding = frame[1];
    const payload = frame.subarray(IMAGE_HEADER_BYTES);
    if (encoding === IMAGE_ENCODING.raw)
        return payload.length === RAW_IMAGE_BYTES;
    if (encoding !== IMAGE_ENCODING.rle || payload.length === 0 || payload.length % 2 !== 0)
        return false;
    let decodedLength = 0;
    for (let index = 0; index < payload.length; index += 2) {
        const runLength = payload[index];
        if (runLength === undefined || runLength === 0)
            return false;
        decodedLength += runLength;
    }
    return decodedLength === RAW_IMAGE_BYTES;
};
export const validateClientMessage = (value) => {
    if (!isRecord(value) || typeof value.type !== 'string')
        return { error: 'invalid_message' };
    switch (value.type) {
        case 'join_requester':
        case 'update_requester':
            if (!hasExactKeys(value, ['type', 'text']) || typeof value.text !== 'string')
                return { error: 'invalid_message' };
            if (value.text.trim().length === 0 || Array.from(value.text).length > REQUEST_TEXT_MAX_LENGTH)
                return { error: 'invalid_request' };
            return { message: { type: value.type, text: value.text } };
        case 'join_painter':
        case 'leave_queue':
        case 'ping':
            if (!hasExactKeys(value, ['type']))
                return { error: 'invalid_message' };
            return { message: { type: value.type } };
        case 'rtc_signal':
            if (!hasExactKeys(value, ['type', 'matchId', 'signal']) || !isValidMatchId(value.matchId) || !isRtcSignal(value.signal))
                return { error: 'invalid_message' };
            return { message: { type: 'rtc_signal', matchId: value.matchId, signal: value.signal } };
        case 'request_relay':
        case 'begin_p2p_delivery':
        case 'cancel_p2p_delivery':
        case 'p2p_delivery_received':
            if (!hasExactKeys(value, ['type', 'matchId']) || !isValidMatchId(value.matchId))
                return { error: 'invalid_message' };
            return { message: { type: value.type, matchId: value.matchId } };
        default:
            return { error: 'invalid_message' };
    }
};
