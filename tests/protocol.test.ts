import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  DRAWING_DURATION_MS,
  IMAGE_ENCODING,
  IMAGE_HEADER_BYTES,
  IMAGE_PROTOCOL_VERSION,
  MATCH_INTERVAL_MS,
  MAX_IMAGE_FRAME_BYTES,
  RAW_IMAGE_BYTES,
  REQUEST_TEXT_MAX_LENGTH,
} from '../shared/src/protocol.js'
import type { ClientMessage, ServerMessage } from '../shared/src/protocol.js'

test('shared protocol constants match the specification', () => {
  assert.equal(REQUEST_TEXT_MAX_LENGTH, 100)
  assert.equal(MATCH_INTERVAL_MS, 30_000)
  assert.equal(DRAWING_DURATION_MS, 180_000)
  assert.deepEqual([CANVAS_WIDTH, CANVAS_HEIGHT, RAW_IMAGE_BYTES], [256, 256, 8192])
  assert.deepEqual(IMAGE_ENCODING, { raw: 0, rle: 1 })
  assert.equal(IMAGE_PROTOCOL_VERSION, 1)
  assert.equal(IMAGE_HEADER_BYTES, 2)
  assert.equal(MAX_IMAGE_FRAME_BYTES, 16 * 1024)
})

test('client and server message unions accept protocol message shapes', () => {
  const clientMessages: ClientMessage[] = [
    { type: 'join_requester', text: 'ねこを描いてください' },
    { type: 'join_painter' },
    { type: 'leave_queue' },
    { type: 'ping' },
  ]
  const serverMessages: ServerMessage[] = [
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
    { type: 'error', code: 'invalid_message' },
  ]

  assert.equal(clientMessages.length, 4)
  assert.equal(serverMessages.length, 7)
})