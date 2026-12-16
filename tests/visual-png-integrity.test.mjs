// C1 / M5: an incomplete screenshot must never be counted as a zero-pixel diff.
import assert from 'node:assert/strict';
import test from 'node:test';
import {crc32, deflateSync} from 'node:zlib';
import {comparePng, decodePng, encodePng} from './visual/lib/png-diff.mjs';

const rgba = Buffer.from([11, 22, 33, 255, 44, 55, 66, 0]);
const reference = encodePng(2, 1, rgba);
const row = [0, ...rgba]; // No filter; a missing final alpha would look like zero.

// Use Node's CRC independently of the screenshot helper, including for bad rows.
function chunk(type, data) {
  const buf = Buffer.alloc(12 + data.length);
  buf.writeUInt32BE(data.length, 0);
  buf.write(type, 4);
  data.copy(buf, 8);
  buf.writeUInt32BE(crc32(buf.subarray(4, -4)), buf.length - 4);
  return buf;
}

function splitPng(colorType, scanline) {
  const header = Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, colorType, 0, 0, 0]);
  const data = deflateSync(Buffer.from(scanline));
  return Buffer.concat([
    reference.subarray(0, 8), chunk('IHDR', header), chunk('tEXt', Buffer.from('Scene\0fixture')),
    chunk('IDAT', data.subarray(0, 3)), chunk('IDAT', data.subarray(3)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('C1: valid RGB and RGBA screenshots retain pixels across metadata and split IDAT', () => {
  const rgb = splitPng(2, [0, 11, 22, 33, 44, 55, 66]);
  assert.deepEqual([...decodePng(rgb).data], [11, 22, 33, 255, 44, 55, 66, 255]);
  const split = splitPng(6, row);
  assert.deepEqual([...decodePng(split).data], [...rgba]);
  assert.equal(comparePng(split, reference, {channelTolerance: 0}).diffPixels, 0);
  assert.equal(comparePng(rgb, reference, {channelTolerance: 0}).diffPixels, 1);
});

const wrongCrc = Buffer.from(reference);
wrongCrc[wrongCrc.length - 13] ^= 1; // Final IDAT CRC byte, immediately before IEND.
for (const [name, png, reason] of [
  ['missing IEND', reference.subarray(0, -12), /Missing PNG IEND/],
  ['truncated IEND', reference.subarray(0, -1), /Truncated PNG IEND/],
  ['truncated IDAT checksum', reference.subarray(0, -13), /Truncated PNG IDAT/],
  ['wrong IDAT checksum', wrongCrc, /Invalid PNG IDAT CRC/],
  ['short scanline', splitPng(6, row.slice(0, -1)), /PNG scanline length/],
  ['long scanline', splitPng(6, [...row, 0]), /PNG scanline length/],
]) {
  test('C1: reject ' + name + ' on either side of a screenshot comparison', () => {
    assert.throws(() => comparePng(png, reference, {channelTolerance: 0}), reason);
    assert.throws(() => comparePng(reference, png, {channelTolerance: 0}), reason);
  });
}
