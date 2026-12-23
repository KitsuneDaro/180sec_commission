import { IMAGE_ENCODING, IMAGE_HEADER_BYTES, IMAGE_PROTOCOL_VERSION, MAX_IMAGE_FRAME_BYTES, RAW_IMAGE_BYTES, } from '../../../shared/src/protocol.js';
export const encodeImageFrame = (rawImage) => {
    if (rawImage.length !== RAW_IMAGE_BYTES) {
        throw new Error(`Image must contain exactly ${RAW_IMAGE_BYTES} bytes`);
    }
    const runs = [];
    for (let index = 0; index < rawImage.length;) {
        const value = rawImage[index];
        if (value === undefined) {
            throw new Error('Image data is incomplete');
        }
        let runLength = 1;
        while (runLength < 255 &&
            index + runLength < rawImage.length &&
            rawImage[index + runLength] === value) {
            runLength += 1;
        }
        runs.push(runLength, value);
        index += runLength;
    }
    const useRle = runs.length < rawImage.length;
    const payloadLength = useRle ? runs.length : rawImage.length;
    const frame = new Uint8Array(IMAGE_HEADER_BYTES + payloadLength);
    frame[0] = IMAGE_PROTOCOL_VERSION;
    frame[1] = useRle ? IMAGE_ENCODING.rle : IMAGE_ENCODING.raw;
    frame.set(useRle ? runs : rawImage, IMAGE_HEADER_BYTES);
    if (frame.length > MAX_IMAGE_FRAME_BYTES) {
        throw new Error('Encoded image exceeds the maximum frame size');
    }
    return frame;
};
export const decodeImageFrame = (frame) => {
    if (frame.length < IMAGE_HEADER_BYTES ||
        frame.length > MAX_IMAGE_FRAME_BYTES ||
        frame[0] !== IMAGE_PROTOCOL_VERSION) {
        throw new Error('Image frame header or size is invalid');
    }
    const encoding = frame[1];
    const payload = frame.subarray(IMAGE_HEADER_BYTES);
    if (encoding === IMAGE_ENCODING.raw) {
        if (payload.length !== RAW_IMAGE_BYTES) {
            throw new Error('Raw image payload has an invalid size');
        }
        return payload.slice();
    }
    if (encoding !== IMAGE_ENCODING.rle || payload.length === 0 || payload.length % 2 !== 0) {
        throw new Error('RLE image payload is invalid');
    }
    const rawImage = new Uint8Array(RAW_IMAGE_BYTES);
    let outputOffset = 0;
    for (let index = 0; index < payload.length; index += 2) {
        const runLength = payload[index];
        const value = payload[index + 1];
        if (runLength === undefined || runLength === 0 || value === undefined) {
            throw new Error('RLE image contains an invalid run');
        }
        if (outputOffset + runLength > rawImage.length) {
            throw new Error('RLE image expands beyond the expected size');
        }
        rawImage.fill(value, outputOffset, outputOffset + runLength);
        outputOffset += runLength;
    }
    if (outputOffset !== rawImage.length) {
        throw new Error('RLE image does not expand to the expected size');
    }
    return rawImage;
};
export const pixelsToOneBitImage = (rgba) => {
    if (rgba.length !== RAW_IMAGE_BYTES * 8 * 4) {
        throw new Error('Canvas pixel data has an invalid size');
    }
    const rawImage = new Uint8Array(RAW_IMAGE_BYTES);
    const pixelCount = RAW_IMAGE_BYTES * 8;
    for (let pixelIndex = 0; pixelIndex < pixelCount; pixelIndex += 1) {
        const red = rgba[pixelIndex * 4];
        const green = rgba[pixelIndex * 4 + 1];
        const blue = rgba[pixelIndex * 4 + 2];
        if (red === undefined || green === undefined || blue === undefined) {
            throw new Error('Canvas pixel data is incomplete');
        }
        if ((red + green + blue) / 3 < 128) {
            const byteIndex = Math.floor(pixelIndex / 8);
            const currentByte = rawImage[byteIndex];
            if (currentByte === undefined) {
                throw new Error('Canvas pixel data is incomplete');
            }
            rawImage[byteIndex] = currentByte | (1 << (7 - (pixelIndex % 8)));
        }
    }
    return rawImage;
};
export const oneBitImageToRgba = (rawImage) => {
    if (rawImage.length !== RAW_IMAGE_BYTES) {
        throw new Error(`Image must contain exactly ${RAW_IMAGE_BYTES} bytes`);
    }
    const rgba = new Uint8ClampedArray(RAW_IMAGE_BYTES * 8 * 4);
    for (let pixelIndex = 0; pixelIndex < RAW_IMAGE_BYTES * 8; pixelIndex += 1) {
        const byte = rawImage[Math.floor(pixelIndex / 8)];
        if (byte === undefined) {
            throw new Error('Image data is incomplete');
        }
        const color = byte & (1 << (7 - (pixelIndex % 8))) ? 0 : 255;
        const pixelOffset = pixelIndex * 4;
        rgba[pixelOffset] = color;
        rgba[pixelOffset + 1] = color;
        rgba[pixelOffset + 2] = color;
        rgba[pixelOffset + 3] = 255;
    }
    return rgba;
};
