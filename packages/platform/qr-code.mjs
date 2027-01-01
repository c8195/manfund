/**
 * Clean-room pure-JS ISO/IEC 18004 Model 2 QR Code encoder.
 * Supports Byte mode, Error Correction Level M, Versions 1-10 (up to 213 UTF-8 bytes).
 * Zero external network calls and zero external dependencies.
 */

import { stripBidiChars } from './markdown-safe.mjs';
import { escapeXml, escapeXmlAttribute } from './safelink.mjs';

export const QR_MAX_BYTES = 213;

// Version specifications for ISO/IEC 18004 EC Level M (versions 1..10)
const VERSION_SPECS = [
  null,
  { version: 1, size: 21, dataCodewords: 16, ecPerBlock: 10, groups: [[1, 16]], alignment: [] },
  { version: 2, size: 25, dataCodewords: 28, ecPerBlock: 16, groups: [[1, 28]], alignment: [6, 18] },
  { version: 3, size: 29, dataCodewords: 44, ecPerBlock: 26, groups: [[1, 44]], alignment: [6, 22] },
  { version: 4, size: 33, dataCodewords: 64, ecPerBlock: 18, groups: [[2, 32]], alignment: [6, 26] },
  { version: 5, size: 37, dataCodewords: 86, ecPerBlock: 24, groups: [[2, 43]], alignment: [6, 30] },
  { version: 6, size: 41, dataCodewords: 108, ecPerBlock: 16, groups: [[4, 27]], alignment: [6, 34] },
  { version: 7, size: 45, dataCodewords: 124, ecPerBlock: 18, groups: [[4, 31]], alignment: [6, 22, 38] },
  { version: 8, size: 49, dataCodewords: 154, ecPerBlock: 22, groups: [[2, 38], [2, 39]], alignment: [6, 24, 42] },
  { version: 9, size: 53, dataCodewords: 182, ecPerBlock: 22, groups: [[3, 36], [2, 37]], alignment: [6, 26, 46] },
  { version: 10, size: 57, dataCodewords: 216, ecPerBlock: 26, groups: [[4, 43], [1, 44]], alignment: [6, 28, 50] },
];

// GF(256) with primitive polynomial 0x11D (x^8 + x^4 + x^3 + x^2 + 1)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function computeFormatBits(mask) {
  // EC Level M = 0b00
  const data = mask & 0x7;
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) {
      rem ^= poly << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version) {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) {
      rem ^= poly << (i - 12);
    }
  }
  return (version << 12) | rem;
}

function selectVersion(byteLength) {
  for (let v = 1; v < VERSION_SPECS.length; v++) {
    const spec = VERSION_SPECS[v];
    const countBits = v >= 10 ? 16 : 8;
    const capacityBits = spec.dataCodewords * 8 - 4 - countBits;
    if (byteLength * 8 <= capacityBits) {
      return spec;
    }
  }
  throw new Error(`QR_INPUT_TOO_LONG: maximum ${QR_MAX_BYTES} UTF-8 bytes supported`);
}

function buildCodewords(bytes, spec) {
  const countBits = spec.version >= 10 ? 16 : 8;
  const totalDataBits = spec.dataCodewords * 8;
  const bits = [];

  const pushBits = (value, length) => {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >> i) & 1);
    }
  };

  // Mode 0100 (Byte)
  pushBits(0b0100, 4);
  pushBits(bytes.length, countBits);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  // Terminator (up to 4 zero bits)
  const termLen = Math.min(4, totalDataBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i + b];
    dataBytes.push(val);
  }

  // Pad codewords alternating 0xEC, 0x11
  let padIdx = 0;
  while (dataBytes.length < spec.dataCodewords) {
    dataBytes.push(padIdx % 2 === 0 ? 0xec : 0x11);
    padIdx++;
  }

  // Split into RS blocks & interleave
  const blocks = [];
  let offset = 0;
  for (const [count, blockDataLen] of spec.groups) {
    for (let i = 0; i < count; i++) {
      const slice = Uint8Array.from(dataBytes.slice(offset, offset + blockDataLen));
      offset += blockDataLen;
      const ec = rsComputeEc(slice, spec.ecPerBlock);
      blocks.push({ data: slice, ec });
    }
  }

  const out = [];
  const maxDataLen = Math.max(...blocks.map(b => b.data.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const b of blocks) {
      if (i < b.data.length) out.push(b.data[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const b of blocks) {
      out.push(b.ec[i]);
    }
  }
  return out;
}

function createFunctionGrid(spec) {
  const { size, alignment, version } = spec;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  // Finder patterns + 1-module light separators
  const placeFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inSeparator = dr === -1 || dr === 7 || dc === -1 || dc === 7;
        const dark =
          !inSeparator &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    setFunc(6, i, dark);
    setFunc(i, 6, dark);
  }

  // Alignment patterns (v >= 2)
  for (const ar of alignment) {
    for (const ac of alignment) {
      if ((ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 8) || (ar >= size - 8 && ac <= 8)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) === 2 || (dr === 0 && dc === 0);
          setFunc(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // Dark module
  setFunc(4 * version + 9, 8, true);

  // Reserve format info modules
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = size - 8; i < size; i++) {
    isFunc[8][i] = 1;
  }
  for (let i = size - 7; i < size; i++) {
    isFunc[i][8] = 1;
  }

  // Version info (v >= 7)
  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((vBits >> i) & 1) === 1;
      const r1 = Math.floor(i / 3);
      const c1 = size - 11 + (i % 3);
      setFunc(r1, c1, dark);
      setFunc(c1, r1, dark);
    }
  }

  return { modules, isFunc };
}

function placeDataBits(modules, isFunc, codewords) {
  const size = modules.length;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;

  let col = size - 1;
  let upward = true;
  while (col > 0) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (isFunc[row][c]) continue;
        let dark = false;
        if (bitIndex < totalBits) {
          const cw = codewords[bitIndex >> 3];
          dark = ((cw >> (7 - (bitIndex & 7))) & 1) === 1;
          bitIndex++;
        }
        modules[row][c] = dark ? 1 : 0;
      }
    }
    col -= 2;
    upward = !upward;
  }
}

function maskMatches(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function writeFormatBits(grid, mask) {
  const size = grid.length;
  const fmt = computeFormatBits(mask);
  const bit = idx => ((fmt >> idx) & 1) === 1;

  // Copy 1: top-left around finder
  const coords1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = coords1[i];
    grid[r][c] = bit(14 - i) ? 1 : 0;
  }

  // Copy 2: bottom-left & top-right
  for (let i = 0; i < 7; i++) {
    grid[size - 1 - i][8] = bit(14 - i) ? 1 : 0;
  }
  for (let i = 0; i < 8; i++) {
    grid[8][size - 8 + i] = bit(7 - i) ? 1 : 0;
  }
}

function computePenalty(grid) {
  const size = grid.length;
  let penalty = 0;

  // N1: 5+ consecutive same color in rows and columns
  for (let r = 0; r < size; r++) {
    let runColor = grid[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (grid[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = grid[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = grid[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (grid[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = grid[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // N2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (grid[r][c + 1] === v && grid[r + 1][c] === v && grid[r + 1][c + 1] === v) {
        penalty += 3;
      }
    }
  }

  // N3: 10111010000 or 00001011101
  const matchesN3 = (arr, start, forward) => {
    const pat = forward ? [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0] : [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let k = 0; k < 11; k++) {
      if (arr[start + k] !== pat[k]) return false;
    }
    return true;
  };
  for (let r = 0; r < size; r++) {
    const row = grid[r];
    for (let c = 0; c <= size - 11; c++) {
      if (matchesN3(row, c, true) || matchesN3(row, c, false)) penalty += 40;
    }
  }
  const colBuf = new Uint8Array(size);
  for (let c = 0; c < size; c++) {
    for (let r = 0; r < size; r++) colBuf[r] = grid[r][c];
    for (let r = 0; r <= size - 11; r++) {
      if (matchesN3(colBuf, r, true) || matchesN3(colBuf, r, false)) penalty += 40;
    }
  }

  // N4: dark module balance around 50%
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) darkCount += grid[r][c];
  }
  const percent = (darkCount * 100) / (size * size);
  const k = Math.floor(Math.abs(percent - 50) / 5);
  penalty += k * 10;

  return penalty;
}

/**
 * Encodes UTF-8 text into a deterministic ISO/IEC 18004 Model 2 QR matrix (Byte mode, EC Level M).
 */
export function encodeQrMatrix(text) {
  const input = String(text ?? '');
  if (!input) {
    throw new Error('QR_INPUT_EMPTY');
  }
  const bytes = new TextEncoder().encode(input);
  if (bytes.length > QR_MAX_BYTES) {
    throw new Error(`QR_INPUT_TOO_LONG: ${bytes.length} bytes exceeds ${QR_MAX_BYTES}`);
  }
  const spec = selectVersion(bytes.length);
  const codewords = buildCodewords(bytes, spec);
  const { modules: baseModules, isFunc } = createFunctionGrid(spec);
  placeDataBits(baseModules, isFunc, codewords);

  let bestMask = 0;
  let bestPenalty = Infinity;
  let bestGrid = null;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row, r) => {
      const out = new Uint8Array(spec.size);
      for (let c = 0; c < spec.size; c++) {
        out[c] = isFunc[r][c] ? row[c] : (row[c] ^ (maskMatches(mask, r, c) ? 1 : 0));
      }
      return out;
    });
    writeFormatBits(candidate, mask);
    const penalty = computePenalty(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
      bestGrid = candidate;
    }
  }

  return {
    version: spec.version,
    size: spec.size,
    ecc: 'M',
    mask: bestMask,
    modules: bestGrid.map(row => Array.from(row, v => v === 1)),
  };
}

/**
 * Encodes text into a deterministic, XML-safe SVG QR code (EC Level M, versions 1-10).
 */
export function encodeQrSvg(text, options = {}) {
  const margin = Math.max(0, Math.min(16, Number.isFinite(Number(options.margin)) ? Math.floor(Number(options.margin)) : 4));
  const moduleSize = Math.max(1, Math.min(32, Number.isFinite(Number(options.moduleSize)) ? Math.floor(Number(options.moduleSize)) : 6));
  const title = stripBidiChars(options.title ?? 'Starter pack QR code').trim() || 'QR code';
  const darkColor = /^#[0-9a-fA-F]{3,8}$/.test(String(options.darkColor || '')) ? String(options.darkColor) : '#0f172a';
  const lightColor = /^#[0-9a-fA-F]{3,8}$/.test(String(options.lightColor || '')) ? String(options.lightColor) : '#ffffff';

  const matrix = encodeQrMatrix(text);
  const pixelSize = (matrix.size + margin * 2) * moduleSize;

  // Merge consecutive horizontal dark modules into clean <rect> elements
  const rects = [];
  for (let r = 0; r < matrix.size; r++) {
    const row = matrix.modules[r];
    let c = 0;
    while (c < matrix.size) {
      if (!row[c]) {
        c++;
        continue;
      }
      let run = 1;
      while (c + run < matrix.size && row[c + run]) run++;
      const x = (c + margin) * moduleSize;
      const y = (r + margin) * moduleSize;
      const w = run * moduleSize;
      rects.push(`<rect x="${x}" y="${y}" width="${w}" height="${moduleSize}" fill="${darkColor}"/>`);
      c += run;
    }
  }

  const safeTitle = escapeXml(title);
  const safeAria = escapeXmlAttribute(title);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pixelSize} ${pixelSize}" width="${pixelSize}" height="${pixelSize}" role="img" aria-label="${safeAria}" shape-rendering="crispEdges">`,
    `<title>${safeTitle}</title>`,
    `<rect x="0" y="0" width="${pixelSize}" height="${pixelSize}" fill="${lightColor}"/>`,
    ...rects,
    '</svg>',
  ].join('\n');

  return {
    svg,
    size: pixelSize,
    version: matrix.version,
    ecc: 'M',
  };
}
