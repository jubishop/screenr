import { inflateSync } from "node:zlib";

// Tells whether two of the App Store listing's screenshots show the same
// screen, for bin/app-store-listing --screenshots, which replaces only the
// ones that don't.

// The status bar's clock sits left of the Dynamic Island, in the left third of
// the shortest status bar among the listing's sizes, 59 points at 3x.
const clock = { width: 1 / 3, height: 59 * 3 };
// The Simulator draws a few pixels one level apart from one run to another, as
// under the tab bar's glass on 2026-12-22, which no one can see.
const drawingNoise = 2;

// The pixels of a PNG as bin/check-ios's UI tests write it: 8-bit RGB, not
// interlaced. Another kind, or a damaged file, has none.
function pixels(png: Uint8Array) {
  const file = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  const parts: Buffer[] = [];
  // After the signature, each chunk is its length, type, data, and checksum.
  for (let at = 8; at + 12 <= file.length;) {
    const length = file.readUInt32BE(at);
    const type = file.toString("latin1", at + 4, at + 8);
    const data = file.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      const [depth, color, , , interlace] = data.subarray(8);
      if (depth !== 8 || color !== 2 || interlace !== 0) return undefined;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
    } else if (type === "IDAT") parts.push(data);
    at += 12 + length;
  }
  const stride = width * 3;
  let packed: Buffer;
  try {
    packed = inflateSync(Buffer.concat(parts));
  } catch {
    return undefined;
  }
  if (!stride || packed.length !== (stride + 1) * height) return undefined;
  // Undoes each row's filter, which its first byte names
  // (https://www.w3.org/TR/png-3/#9Filters).
  const rgb = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const from = y * (stride + 1);
    const row = y * stride;
    const filter = packed[from]!;
    for (let x = 0; x < stride; x++) {
      const left = x >= 3 ? rgb[row + x - 3]! : 0;
      const up = y ? rgb[row - stride + x]! : 0;
      const corner = y && x >= 3 ? rgb[row - stride + x - 3]! : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const base = left + up - corner;
        const [toLeft, toUp, toCorner] = [left, up, corner].map((value) =>
          Math.abs(base - value),
        ) as [number, number, number];
        guess =
          toLeft <= toUp && toLeft <= toCorner
            ? left
            : toUp <= toCorner
              ? up
              : corner;
      }
      rgb[row + x] = packed[from + 1 + x]! + guess;
    }
  }
  return { width, height, rgb };
}

// Whether two screenshots match in everything but the clock. Two it can't read
// match only byte for byte.
export function sameScreen(one: Uint8Array, other: Uint8Array) {
  if (Buffer.compare(one, other) === 0) return true;
  const [first, second] = [pixels(one), pixels(other)];
  if (
    !first ||
    !second ||
    first.width !== second.width ||
    first.height !== second.height
  )
    return false;
  const clockWidth = first.width * clock.width;
  for (let at = 0; at < first.rgb.length; at++) {
    if (Math.abs(first.rgb[at]! - second.rgb[at]!) <= drawingNoise) continue;
    const pixel = Math.floor(at / 3);
    if (
      pixel % first.width >= clockWidth ||
      Math.floor(pixel / first.width) >= clock.height
    )
      return false;
  }
  return true;
}
