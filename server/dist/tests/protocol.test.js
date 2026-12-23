import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CANVAS_HEIGHT, CANVAS_WIDTH, DRAWING_DURATION_MS, IMAGE_ENCODING, IMAGE_HEADER_BYTES, IMAGE_PROTOCOL_VERSION, MATCH_INTERVAL_MS, MAX_IMAGE_FRAME_BYTES, RAW_IMAGE_BYTES, REQUEST_TEXT_MAX_LENGTH, } from '../shared/src/protocol.js';
import { decodeImageFrame, encodeImageFrame, oneBitImageToRgba, pixelsToOneBitImage, } from '../client/src/utils/imageCodec.js';
test('shared protocol constants match the specification', () => {
    assert.equal(REQUEST_TEXT_MAX_LENGTH, 100);
    assert.equal(MATCH_INTERVAL_MS, 30_000);
    assert.equal(DRAWING_DURATION_MS, 180_000);
    assert.deepEqual([CANVAS_WIDTH, CANVAS_HEIGHT, RAW_IMAGE_BYTES], [512, 512, 32768]);
    assert.deepEqual(IMAGE_ENCODING, { raw: 0, rle: 1 });
    assert.equal(IMAGE_PROTOCOL_VERSION, 1);
    assert.equal(IMAGE_HEADER_BYTES, 2);
    assert.equal(MAX_IMAGE_FRAME_BYTES, 32 * 1024 + IMAGE_HEADER_BYTES);
});
test('client and server message unions accept protocol message shapes', () => {
    const clientMessages = [
        { type: 'join_requester', text: 'ねこを描いてください' },
        { type: 'join_painter' },
        { type: 'leave_queue' },
        { type: 'ping' },
        {
            type: 'rtc_signal',
            matchId: 'match-1',
            signal: { type: 'offer', sdp: 'v=0\r\n' },
        },
        { type: 'request_relay', matchId: 'match-1' },
        { type: 'begin_p2p_delivery', matchId: 'match-1' },
        { type: 'cancel_p2p_delivery', matchId: 'match-1' },
        { type: 'p2p_delivery_received', matchId: 'match-1' },
    ];
    const serverMessages = [
        { type: 'tick_sync', serverTime: 1_800_000_000_000, nextBatchInMs: 30_000 },
        { type: 'matched', matchId: 'match-1', role: 'requester', endsAt: 1_800_000_180_000 },
        {
            type: 'matched',
            matchId: 'match-1',
            role: 'painter',
            text: 'ねこを描いてください',
            endsAt: 1_800_000_180_000,
        },
        { type: 'match_timeout', matchId: 'match-1' },
        { type: 'peer_disconnected', matchId: 'match-1' },
        { type: 'delivered', matchId: 'match-1' },
        { type: 'p2p_delivery_ready', matchId: 'match-1' },
        { type: 'p2p_delivery_cancelled', matchId: 'match-1' },
        {
            type: 'rtc_signal',
            matchId: 'match-1',
            from: 'painter',
            signal: { type: 'offer', sdp: 'v=0\r\n' },
        },
        { type: 'relay_fallback', matchId: 'match-1' },
        { type: 'error', code: 'invalid_message' },
    ];
    assert.equal(clientMessages.length, 9);
    assert.equal(serverMessages.length, 11);
});
test('raw and RLE image frames encode and decode without losing pixels', () => {
    const solidImage = new Uint8Array(RAW_IMAGE_BYTES).fill(0xff);
    const compressedFrame = encodeImageFrame(solidImage);
    assert.equal(compressedFrame[1], IMAGE_ENCODING.rle);
    assert.deepEqual(decodeImageFrame(compressedFrame), solidImage);
    const noisyImage = Uint8Array.from({ length: RAW_IMAGE_BYTES }, (_value, index) => index % 256);
    const rawFrame = encodeImageFrame(noisyImage);
    assert.equal(rawFrame[1], IMAGE_ENCODING.raw);
    assert.equal(rawFrame.length, IMAGE_HEADER_BYTES + RAW_IMAGE_BYTES);
    assert.deepEqual(decodeImageFrame(rawFrame), noisyImage);
});
test('one-bit pixels use black for set bits and white for clear bits', () => {
    const rgba = new Uint8ClampedArray(RAW_IMAGE_BYTES * 8 * 4).fill(255);
    rgba[0] = 0;
    rgba[1] = 0;
    rgba[2] = 0;
    const rawImage = pixelsToOneBitImage(rgba);
    assert.equal(rawImage[0], 0x80);
    const decodedRgba = oneBitImageToRgba(rawImage);
    assert.deepEqual(Array.from(decodedRgba.slice(0, 8)), [0, 0, 0, 255, 255, 255, 255, 255]);
});
test('image decoder rejects malformed headers and incomplete RLE data', () => {
    assert.throws(() => decodeImageFrame(new Uint8Array(IMAGE_HEADER_BYTES)));
    const invalidRle = new Uint8Array(IMAGE_HEADER_BYTES + 2);
    invalidRle[0] = IMAGE_PROTOCOL_VERSION;
    invalidRle[1] = IMAGE_ENCODING.rle;
    invalidRle[2] = 0;
    invalidRle[3] = 255;
    assert.throws(() => decodeImageFrame(invalidRle));
});
