export const REQUEST_TEXT_MAX_LENGTH = 100;
export const MATCH_INTERVAL_MS = 30_000;
export const DRAWING_DURATION_MS = 180_000;
export const HEARTBEAT_INTERVAL_MS = 30_000;
export const CANVAS_WIDTH = 512;
export const CANVAS_HEIGHT = 512;
export const RAW_IMAGE_BYTES = (CANVAS_WIDTH * CANVAS_HEIGHT) / 8;
export const IMAGE_PROTOCOL_VERSION = 0x01;
export const IMAGE_HEADER_BYTES = 2;
export const MAX_IMAGE_FRAME_BYTES = IMAGE_HEADER_BYTES + RAW_IMAGE_BYTES;
export const IMAGE_ENCODING = {
    raw: 0,
    rle: 1,
};
