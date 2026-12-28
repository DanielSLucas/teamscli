export interface ImageSize {
  width: number;
  height: number;
}

/**
 * Pixel size from the header of a PNG, GIF, WebP or JPEG. Null when it cannot be read, and for JPEGs that
 * Exif rotates by 90 degrees, whose displayed size depends on whether the viewer applies the rotation.
 */
export function imageSize(data: Uint8Array): ImageSize | null {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  try {
    const size = readSize(bytes);
    return size && size.width > 0 && size.height > 0 ? size : null;
  } catch (error) {
    // Reading past the end of a truncated file.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function readSize(bytes: Buffer): ImageSize | null {
  const ascii = (start: number, end: number) => bytes.toString('latin1', start, end);
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return webpSize(bytes, ascii(12, 16));
  if (bytes.length > 2 && bytes.readUInt16BE(0) === 0xffd8) return jpegSize(bytes);
  return null;
}

function webpSize(bytes: Buffer, chunk: string): ImageSize | null {
  if (chunk === 'VP8X') return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  if (chunk === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  if (chunk === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return null;
}

function jpegSize(bytes: Buffer): ImageSize | null {
  let offset = 2;
  while (bytes[offset] === 0xff) {
    const marker = bytes.readUInt8(offset + 1);
    if (marker === 0xff) {
      // Fill byte before a marker.
      offset += 1;
      continue;
    }
    // Start of frame; C4, C8 and CC are other segments in the same range.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
    }
    const length = bytes.readUInt16BE(offset + 2);
    if (marker === 0xe1 && exifOrientation(bytes.subarray(offset + 4, offset + 2 + length)) >= 5) return null;
    offset += 2 + length;
  }
  return null;
}

/** Exif orientation (1-8; 5 and above swap width and height), or 1 when absent. */
function exifOrientation(segment: Buffer): number {
  if (segment.toString('latin1', 0, 6) !== 'Exif\0\0') return 1;
  const tiff = segment.subarray(6);
  const littleEndian = tiff.toString('latin1', 0, 2) === 'II';
  const uint16 = (at: number) => littleEndian ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at);
  const directory = littleEndian ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  for (let i = 0; i < uint16(directory); i++) {
    const entry = directory + 2 + i * 12;
    if (uint16(entry) === 0x0112) return uint16(entry + 8);
  }
  return 1;
}
