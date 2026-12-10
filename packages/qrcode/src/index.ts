/**
 * A dependency free QR encoder for the short URIs an application renders
 * inline, such as a TOTP provisioning URI. Byte mode, error correction level M,
 * versions 1 to 10, with the mask chosen by the standard's four penalty rules.
 */

const EC_LEVEL_M = 'M';

const MAX_VERSION = 10;

const VERSION_SPECS_M: readonly (readonly [number, number, number, number])[] =
  [
    [16, 10, 1, 0],
    [28, 16, 1, 0],
    [44, 26, 1, 0],
    [64, 18, 2, 0],
    [86, 24, 2, 0],
    [108, 16, 4, 0],
    [124, 18, 4, 0],
    [154, 22, 2, 2],
    [182, 22, 3, 2],
    [216, 26, 4, 1],
  ];

const ALIGNMENT_CENTRES: readonly (readonly number[])[] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

/** A square matrix of modules, `true` being dark. */
export interface QrMatrix {
  size: number;
  modules: boolean[][];
}

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

/**
 * Multiplies two elements of GF(256) through the log and antilog tables.
 *
 * @param a - The first element.
 * @param b - The second element.
 * @returns The product.
 */
function gfMultiply(a: number, b: number): number {
  if (a === 0 || b === 0) {
    return 0;
  }
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

/**
 * The Reed-Solomon generator polynomial of a degree.
 *
 * @param degree - The number of error correction codewords.
 * @returns The polynomial's coefficients, highest degree first.
 */
function generatorPolynomial(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = next[j]! ^ poly[j]!;
      next[j + 1] = next[j + 1]! ^ gfMultiply(poly[j]!, GF_EXP[i]!);
    }
    poly = next;
  }
  return poly;
}

/**
 * The Reed-Solomon error correction codewords for a block of data.
 *
 * @param data - The data codewords.
 * @param count - How many error correction codewords to make.
 * @returns The error correction codewords.
 */
function errorCorrectionCodewords(data: number[], count: number): number[] {
  const generator = generatorPolynomial(count);
  const remainder = new Array<number>(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ remainder[0]!;
    remainder.shift();
    remainder.push(0);
    for (let i = 0; i < generator.length - 1; i += 1) {
      remainder[i] = remainder[i]! ^ gfMultiply(generator[i + 1]!, factor);
    }
  }
  return remainder;
}

/**
 * An append-only sequence of bits, packed into codewords at the end.
 */
class BitBuffer {
  private readonly bits: number[] = [];

  /**
   * Appends the low `length` bits of `value`, most significant first.
   *
   * @param value - The bits to append.
   * @param length - How many bits to take.
   */
  put(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i -= 1) {
      this.bits.push((value >>> i) & 1);
    }
  }

  /**
   * The number of bits held.
   *
   * @returns The bit count.
   */
  get length(): number {
    return this.bits.length;
  }

  /**
   * Packs the bits into bytes, padding the last one with zeros.
   *
   * @returns The codewords.
   */
  toCodewords(): number[] {
    const padded = [...this.bits];
    while (padded.length % 8 !== 0) {
      padded.push(0);
    }
    const bytes: number[] = [];
    for (let i = 0; i < padded.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j += 1) {
        byte = (byte << 1) | padded[i + j]!;
      }
      bytes.push(byte);
    }
    return bytes;
  }
}

/**
 * The smallest version whose byte mode capacity holds the data.
 *
 * @param byteLength - The data length in bytes.
 * @returns The version number.
 * @throws Error when the data is more than the largest version holds.
 */
function chooseVersion(byteLength: number): number {
  for (let version = 1; version <= MAX_VERSION; version += 1) {
    const spec = VERSION_SPECS_M[version - 1]!;
    const countBits = version <= 9 ? 8 : 16;
    const needed = 4 + countBits + byteLength * 8;
    if (needed <= spec[0] * 8) {
      return version;
    }
  }
  throw new Error(
    `That value is ${byteLength} bytes, which is more than a version ${MAX_VERSION} QR code holds at error correction level ${EC_LEVEL_M}.`
  );
}

/**
 * The data and error correction codewords for a version, interleaved as the
 * standard lays them out.
 *
 * @param data - The encoded text.
 * @param version - The version number.
 * @returns The final codeword sequence.
 */
function buildCodewords(data: Uint8Array, version: number): number[] {
  const spec = VERSION_SPECS_M[version - 1]!;
  const [totalData, ecPerBlock, group1Blocks, group2Blocks] = spec;
  const totalBlocks = group1Blocks + group2Blocks;
  const group1Size = Math.floor(totalData / totalBlocks);

  const buffer = new BitBuffer();
  buffer.put(0b0100, 4);
  buffer.put(data.length, version <= 9 ? 8 : 16);
  for (const byte of data) {
    buffer.put(byte, 8);
  }
  const remaining = totalData * 8 - buffer.length;
  buffer.put(0, Math.min(4, Math.max(0, remaining)));

  const codewords = buffer.toCodewords();
  const padBytes = [0xec, 0x11];
  let padIndex = 0;
  while (codewords.length < totalData) {
    codewords.push(padBytes[padIndex % 2]!);
    padIndex += 1;
  }

  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (let block = 0; block < totalBlocks; block += 1) {
    const size = block < group1Blocks ? group1Size : group1Size + 1;
    const blockData = codewords.slice(offset, offset + size);
    offset += size;
    dataBlocks.push(blockData);
    ecBlocks.push(errorCorrectionCodewords(blockData, ecPerBlock));
  }

  const result: number[] = [];
  const longestData = Math.max(...dataBlocks.map((block) => block.length));
  for (let i = 0; i < longestData; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) {
        result.push(block[i]!);
      }
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (const block of ecBlocks) {
      result.push(block[i]!);
    }
  }
  return result;
}

type Reserved = boolean[][];

/**
 * A square grid of light modules.
 *
 * @param size - The side length in modules.
 * @returns The grid.
 */
function emptyGrid(size: number): boolean[][] {
  return Array.from({ length: size }, () =>
    new Array<boolean>(size).fill(false)
  );
}

/**
 * Draws a finder pattern and its separator with its top left corner at a
 * position.
 *
 * @param modules - The grid to draw on.
 * @param reserved - The function pattern mask to update.
 * @param row - The top row.
 * @param col - The left column.
 */
function placeFinderPattern(
  modules: boolean[][],
  reserved: Reserved,
  row: number,
  col: number
): void {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const rr = row + r;
      const cc = col + c;
      if (rr < 0 || rr >= modules.length || cc < 0 || cc >= modules.length) {
        continue;
      }
      const inRing = (r === 0 || r === 6) && c >= 0 && c <= 6;
      const inSide = (c === 0 || c === 6) && r >= 0 && r <= 6;
      const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      modules[rr]![cc] = inRing || inSide || inCore;
      reserved[rr]![cc] = true;
    }
  }
}

/**
 * Draws every alignment pattern the version calls for.
 *
 * @param modules - The grid to draw on.
 * @param reserved - The function pattern mask to update.
 * @param version - The version number.
 */
function placeAlignmentPatterns(
  modules: boolean[][],
  reserved: Reserved,
  version: number
): void {
  const centres = ALIGNMENT_CENTRES[version - 1]!;
  const size = modules.length;
  for (const row of centres) {
    for (const col of centres) {
      const nearFinder =
        (row <= 8 && col <= 8) ||
        (row <= 8 && col >= size - 9) ||
        (row >= size - 9 && col <= 8);
      if (nearFinder) {
        continue;
      }
      for (let r = -2; r <= 2; r += 1) {
        for (let c = -2; c <= 2; c += 1) {
          const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
          modules[row + r]![col + c] = dark;
          reserved[row + r]![col + c] = true;
        }
      }
    }
  }
}

/**
 * Draws the timing patterns along row 6 and column 6.
 *
 * @param modules - The grid to draw on.
 * @param reserved - The function pattern mask to update.
 */
function placeTimingPatterns(modules: boolean[][], reserved: Reserved): void {
  const size = modules.length;
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    modules[6]![i] = dark;
    reserved[6]![i] = true;
    modules[i]![6] = dark;
    reserved[i]![6] = true;
  }
}

/**
 * Reserves the format information areas and sets the dark module.
 *
 * @param modules - The grid to draw on.
 * @param reserved - The function pattern mask to update.
 */
function reserveFormatAreas(modules: boolean[][], reserved: Reserved): void {
  const size = modules.length;
  for (let i = 0; i < 9; i += 1) {
    if (!reserved[8]![i]!) {
      reserved[8]![i] = true;
    }
    if (!reserved[i]![8]!) {
      reserved[i]![8] = true;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8]![size - 1 - i] = true;
    reserved[size - 1 - i]![8] = true;
  }
  modules[size - 8]![8] = true;
  reserved[size - 8]![8] = true;
}

/**
 * Places the codewords in the zigzag order, applying the mask to each data
 * module.
 *
 * @param modules - The grid to draw on.
 * @param reserved - The function pattern mask to skip.
 * @param codewords - The final codeword sequence.
 * @param mask - The mask pattern number.
 */
function placeData(
  modules: boolean[][],
  reserved: Reserved,
  codewords: number[],
  mask: number
): void {
  const size = modules.length;
  let bitIndex = 0;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    const rightCol = right <= 6 ? right - 1 : right;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let c = 0; c < 2; c += 1) {
        const col = rightCol - c;
        if (reserved[row]![col]!) {
          continue;
        }
        const byte = codewords[bitIndex >>> 3];
        const bit =
          byte === undefined ? 0 : (byte >>> (7 - (bitIndex & 7))) & 1;
        bitIndex += 1;
        modules[row]![col] =
          bit === 1 ? !maskAt(mask, row, col) : maskAt(mask, row, col);
      }
    }
    upward = !upward;
  }
}

/**
 * Whether a mask pattern flips the module at a position.
 *
 * @param pattern - The mask pattern number.
 * @param row - The module row.
 * @param col - The module column.
 * @returns True when the module is flipped.
 */
function maskAt(pattern: number, row: number, col: number): boolean {
  switch (pattern) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

/**
 * The 15 bit format information for a mask at error correction level M, with
 * its BCH code.
 *
 * @param mask - The mask pattern number.
 * @returns The format bits.
 */
function formatBits(mask: number): number {
  const data = (0b00 << 3) | mask;
  let value = data << 10;
  for (let i = 4; i >= 0; i -= 1) {
    if ((value >>> (10 + i)) & 1) {
      value ^= 0b10100110111 << i;
    }
  }
  return ((data << 10) | value) ^ 0b101010000010010;
}

/**
 * Writes both copies of the format information.
 *
 * @param modules - The grid to draw on.
 * @param mask - The mask pattern number.
 */
function placeFormatInformation(modules: boolean[][], mask: number): void {
  const size = modules.length;
  const bits = formatBits(mask);
  for (let i = 0; i < 15; i += 1) {
    const dark = ((bits >>> i) & 1) === 1;
    if (i < 6) {
      modules[i]![8] = dark;
    } else if (i < 8) {
      modules[i + 1]![8] = dark;
    } else {
      modules[size - 15 + i]![8] = dark;
    }
    if (i < 8) {
      modules[8]![size - 1 - i] = dark;
    } else if (i < 9) {
      modules[8]![15 - i - 1 + 1] = dark;
    } else {
      modules[8]![15 - i - 1] = dark;
    }
  }
}

/**
 * Writes both copies of the version information, for version 7 and above.
 *
 * @param modules - The grid to draw on.
 * @param reserved - The function pattern mask to update.
 * @param version - The version number.
 */
function placeVersionInformation(
  modules: boolean[][],
  reserved: Reserved,
  version: number
): void {
  if (version < 7) {
    return;
  }
  const size = modules.length;
  let value = version << 12;
  for (let i = 5; i >= 0; i -= 1) {
    if ((value >>> (12 + i)) & 1) {
      value ^= 0x1f25 << i;
    }
  }
  const bits = (version << 12) | (value & 0xfff);

  for (let i = 0; i < 18; i += 1) {
    const dark = ((bits >>> i) & 1) === 1;
    const row = Math.floor(i / 3);
    const col = size - 11 + (i % 3);
    modules[row]![col] = dark;
    reserved[row]![col] = true;
    modules[col]![row] = dark;
    reserved[col]![row] = true;
  }
}

/**
 * The standard's penalty score for a masked grid, summing its four rules.
 *
 * @param modules - The masked grid.
 * @returns The penalty score.
 */
function penaltyScore(modules: boolean[][]): number {
  const size = modules.length;
  let score = 0;

  for (let i = 0; i < size; i += 1) {
    for (const readRow of [true, false]) {
      let run = 1;
      for (let j = 1; j < size; j += 1) {
        const current = readRow ? modules[i]![j]! : modules[j]![i]!;
        const previous = readRow ? modules[i]![j - 1]! : modules[j - 1]![i]!;
        if (current === previous) {
          run += 1;
        } else {
          if (run >= 5) {
            score += run - 2;
          }
          run = 1;
        }
      }
      if (run >= 5) {
        score += run - 2;
      }
    }
  }

  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const value = modules[r]![c]!;
      if (
        modules[r]![c + 1]! === value &&
        modules[r + 1]![c]! === value &&
        modules[r + 1]![c + 1]! === value
      ) {
        score += 3;
      }
    }
  }

  const pattern = [true, false, true, true, true, false, true];
  const quiet = [false, false, false, false];
  const matchesAt = (line: boolean[], start: number, seq: boolean[]): boolean =>
    seq.every((value, index) => line[start + index] === value);
  const lines: boolean[][] = [];
  for (let i = 0; i < size; i += 1) {
    lines.push(modules[i]!);
    lines.push(modules.map((row) => row[i]!));
  }
  for (const line of lines) {
    for (let i = 0; i + 7 <= line.length; i += 1) {
      if (!matchesAt(line, i, pattern)) {
        continue;
      }
      const before = i - 4 >= 0 && matchesAt(line, i - 4, quiet);
      const after = i + 11 <= line.length && matchesAt(line, i + 7, quiet);
      if (before || after) {
        score += 40;
      }
    }
  }

  let dark = 0;
  for (const row of modules) {
    for (const value of row) {
      if (value) {
        dark += 1;
      }
    }
  }
  const percent = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;

  return score;
}

/**
 * Encodes `text` as a QR matrix, choosing the smallest version that holds it
 * and the lowest penalty mask. Throws when the text exceeds a version 10 level
 * M symbol.
 *
 * @param text - The text to encode.
 * @returns The module matrix.
 */
export function encodeQrCode(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const version = chooseVersion(bytes.length);
  const codewords = buildCodewords(bytes, version);
  const size = version * 4 + 17;

  let best: boolean[][] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let mask = 0; mask < 8; mask += 1) {
    const modules = emptyGrid(size);
    const reserved = emptyGrid(size);
    placeFinderPattern(modules, reserved, 0, 0);
    placeFinderPattern(modules, reserved, 0, size - 7);
    placeFinderPattern(modules, reserved, size - 7, 0);
    placeAlignmentPatterns(modules, reserved, version);
    placeTimingPatterns(modules, reserved);
    reserveFormatAreas(modules, reserved);
    placeVersionInformation(modules, reserved, version);
    placeData(modules, reserved, codewords, mask);
    placeFormatInformation(modules, mask);

    const score = penaltyScore(modules);
    if (score < bestScore) {
      bestScore = score;
      best = modules;
    }
  }

  return { size, modules: best! };
}

/**
 * Renders the matrix as one SVG path `d` attribute, with the `viewBox` and
 * padded size carrying the four module quiet zone the standard requires. One
 * path rather than a rect per module.
 *
 * @param text - The text to encode.
 * @returns The path data, view box and size.
 */
export function qrCodeSvgPath(text: string): {
  path: string;
  viewBox: string;
  size: number;
} {
  const { size, modules } = encodeQrCode(text);
  const quiet = 4;
  const parts: string[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (modules[row]![col]!) {
        parts.push(`M${col + quiet} ${row + quiet}h1v1h-1z`);
      }
    }
  }
  const total = size + quiet * 2;
  return {
    path: parts.join(''),
    viewBox: `0 0 ${total} ${total}`,
    size: total,
  };
}
