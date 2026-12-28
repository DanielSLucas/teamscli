import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageSize } from '../../src/teams/image-size.ts';

const hex = (value: string) => new Uint8Array(Buffer.from(value.replaceAll(' ', ''), 'hex'));
const sof = 'ffc0 0011 08 0014 0040 03 000000000000000000';
const exif = (orientation: string) => `ffe1 0022 457869660000 4d4d002a00000008 0001 0112 0003 00000001 ${orientation}0000 00000000`;

test('imageSize reads the pixel size of each inline image format', () => {
  const cases = {
    png: '89504e470d0a1a0a 0000000d 49484452 00000040 00000014',
    gif: '474946383961 4000 1400',
    'webp lossy': '52494646 00000000 57454250 56503820 00000000 000000 9d012a 4000 1400',
    'webp lossless': '52494646 00000000 57454250 5650384c 00000000 2f 3fc00400',
    'webp extended': '52494646 00000000 57454250 56503858 0a000000 00000000 3f0000 130000',
    jpeg: `ffd8 ffe0 0004 0000 ${sof}`,
    'jpeg upright in Exif': `ffd8 ${exif('0001')} ${sof}`,
  };
  for (const [name, bytes] of Object.entries(cases)) assert.deepEqual(imageSize(hex(bytes)), { width: 64, height: 20 }, name);
});

test('imageSize gives no size for rotated JPEGs, truncated files and other formats', () => {
  assert.equal(imageSize(hex(`ffd8 ${exif('0006')} ${sof}`)), null);
  assert.equal(imageSize(hex('89504e470d0a1a0a 0000')), null);
  assert.equal(imageSize(hex('ffd8 ffc0 00')), null);
  assert.equal(imageSize(new TextEncoder().encode('not an image')), null);
  assert.equal(imageSize(new Uint8Array()), null);
});
