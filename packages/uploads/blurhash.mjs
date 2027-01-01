/**
 * Clean-room BlurHash encoder and decoder (4x4 default components).
 * Browser-safe: zero `node:*` imports.
 */

const BASE83_ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

const BASE83_INDEX = new Map(
  Array.from(BASE83_ALPHABET, (ch, idx) => [ch, idx]),
);

function encodeBase83(value, length) {
  let out = '';
  let v = Math.trunc(value);
  for (let i = 1; i <= length; i++) {
    const digit = Math.floor(v / 83 ** (length - i)) % 83;
    out += BASE83_ALPHABET[digit];
  }
  return out;
}

function decodeBase83(str) {
  let value = 0;
  for (let i = 0; i < str.length; i++) {
    const digit = BASE83_INDEX.get(str[i]);
    if (digit === undefined) {
      throw new Error('INVALID_BLURHASH_CHAR');
    }
    value = value * 83 + digit;
  }
  return value; // so that we can use it for both sizeFlag and quantisedMaximumValue decoding
}

function srgbToLinear(value) {
  const v = value / 255;
  if (v <= 0.04045) {
    return v / 12.92;
  }
  return ((v + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value) {
  const v = Math.max(0, Math.min(1, value));
  if (v <= 0.0031308) {
    return Math.round(v * 12.92 * 255 + 0.5);
  }
  return Math.round((1.055 * v ** (1 / 2.4) - 0.055) * 255 + 0.5);
}

function signPow(value, exp) {
  return Math.sign(value) * Math.abs(value) ** exp;
}

function encodeDC(r, g, b) {
  const roundedR = linearToSrgb(r);
  const roundedG = linearToSrgb(g);
  const roundedB = linearToSrgb(b);
  return (roundedR << 16) + (roundedG << 8) + roundedB;
}

function encodeAC(r, g, b, maximumValue) {
  const quantR = Math.max(0, Math.min(18, Math.floor(signPow(r / maximumValue, 0.5) * 9 + 9.5)));
  const quantG = Math.max(0, Math.min(18, Math.floor(signPow(g / maximumValue, 0.5) * 9 + 9.5)));
  const quantB = Math.max(0, Math.min(18, Math.floor(signPow(b / maximumValue, 0.5) * 9 + 9.5)));
  return quantR * 19 * 19 + quantG * 19 + quantB;
}

function decodeDC(value) {
  const intR = value >> 16;
  const intG = (value >> 8) & 255;
  const intB = value & 255;
  return [srgbToLinear(intR), srgbToLinear(intG), srgbToLinear(intB)];
}

function decodeAC(value, maximumValue) {
  const quantR = Math.floor(value / (19 * 19));
  const quantG = Math.floor(value / 19) % 19;
  const quantB = value % 19;
  return [
    signPow((quantR - 9) / 9, 2.0) * maximumValue,
    signPow((quantG - 9) / 9, 2.0) * maximumValue,
    signPow((quantB - 9) / 9, 2.0) * maximumValue,
  ];
}

function multiplyBasisFunction(pixels, width, height, xComponent, yComponent) {
  let r = 0;
  let g = 0;
  let b = 0;
  const normalisation = xComponent === 0 && yComponent === 0 ? 1 : 2;
  const bytesPerRow = width * 4;

  for (let y = 0; y < height; y++) {
    const cosY = Math.cos((Math.PI * yComponent * y) / height);
    const rowOffset = y * bytesPerRow;
    for (let x = 0; x < width; x++) {
      const basis = normalisation * Math.cos((Math.PI * xComponent * x) / width) * cosY;
      const offset = rowOffset + x * 4;
      r += basis * srgbToLinear(pixels[offset]);
      g += basis * srgbToLinear(pixels[offset + 1]);
      b += basis * srgbToLinear(pixels[offset + 2]);
    }
  }

  const scale = 1 / (width * height);
  return [r * scale, g * scale, b * scale];
}

export function isValidBlurHash(blurhash) {
  if (typeof blurhash !== 'string' || blurhash.length < 6 || blurhash.length > 128) {
    return false;
  }
  for (let i = 0; i < blurhash.length; i++) {
    if (!BASE83_INDEX.has(blurhash[i])) return false;
  }
  const sizeFlag = decodeBase83(blurhash[0]);
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;
  return blurhash.length === 4 + 2 * numX * numY;
}

export function encodeBlurHash(pixels, width, height, componentX = 4, componentY = 4) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new Error('INVALID_IMAGE_DIMENSIONS');
  }
  if (!Number.isInteger(componentX) || componentX < 1 || componentX > 9 ||
      !Number.isInteger(componentY) || componentY < 1 || componentY > 9) {
    throw new Error('INVALID_BLURHASH_COMPONENTS');
  }
  if (!pixels || typeof pixels.length !== 'number' || pixels.length < width * height * 4) {
    throw new Error('INVALID_PIXEL_BUFFER');
  }

  const factors = [];
  for (let y = 0; y < componentY; y++) {
    for (let x = 0; x < componentX; x++) {
      factors.push(multiplyBasisFunction(pixels, width, height, x, y));
    }
  }

  const dc = factors[0];
  const ac = factors.slice(1);

  let hash = '';
  const sizeFlag = componentX - 1 + (componentY - 1) * 9;
  hash += encodeBase83(sizeFlag, 1);

  let maximumValue;
  if (ac.length > 0) {
    let actualMaximumValue = 0;
    for (const [r, g, b] of ac) {
      actualMaximumValue = Math.max(actualMaximumValue, Math.abs(r), Math.abs(g), Math.abs(b));
    }
    const quantisedMaximumValue = Math.max(0, Math.min(82, Math.floor(actualMaximumValue * 166 - 0.5)));
    maximumValue = (quantisedMaximumValue + 1) / 166;
    hash += encodeBase83(quantisedMaximumValue, 1);
  } else {
    maximumValue = 1;
    hash += encodeBase83(0, 1);
  }

  hash += encodeBase83(encodeDC(dc[0], dc[1], dc[2]), 4);
  for (const [r, g, b] of ac) {
    hash += encodeBase83(encodeAC(r, g, b, maximumValue), 2);
  }
  return hash;
}

export function decodeBlurHash(blurhash, width, height, punch = 1) {
  if (!isValidBlurHash(blurhash)) {
    throw new Error('INVALID_BLURHASH');
  }
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new Error('INVALID_IMAGE_DIMENSIONS');
  }
  const safePunch = Number.isFinite(punch) && punch > 0 ? punch : 1;

  const sizeFlag = decodeBase83(blurhash[0]);
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;

  const quantisedMaximumValue = decodeBase83(blurhash[1]);
  const maximumValue = (quantisedMaximumValue + 1) / 166;

  const colors = new Array(numX * numY);
  colors[0] = decodeDC(decodeBase83(blurhash.slice(2, 6)));
  for (let i = 1; i < colors.length; i++) {
    const start = 4 + i * 2;
    colors[i] = decodeAC(decodeBase83(blurhash.slice(start, start + 2)), maximumValue * safePunch);
  }

  const pixels = new Uint8ClampedArray(width * height * 4);
  const cosXTable = new Float64Array(width * numX);
  for (let x = 0; x < width; x++) {
    for (let i = 0; i < numX; i++) {
      cosXTable[x * numX + i] = Math.cos((Math.PI * x * i) / width);
    }
  }

  for (let y = 0; y < height; y++) {
    const cosY = new Float64Array(numY);
    for (let j = 0; j < numY; j++) {
      cosY[j] = Math.cos((Math.PI * y * j) / height);
    }
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      const xBase = x * numX;
      for (let j = 0; j < numY; j++) {
        const cy = cosY[j];
        const rowBase = j * numX;
        for (let i = 0; i < numX; i++) {
          const basis = cosXTable[xBase + i] * cy;
          const color = colors[rowBase + i];
          r += color[0] * basis;
          g += color[1] * basis;
          b += color[2] * basis;
        }
      }
      const idx = 4 * (x + y * width);
      pixels[idx] = Math.max(0, Math.min(255, linearToSrgb(r)));
      pixels[idx + 1] = Math.max(0, Math.min(255, linearToSrgb(g)));
      pixels[idx + 2] = Math.max(0, Math.min(255, linearToSrgb(b)));
      pixels[idx + 3] = 255;
    }
  }

  return pixels;
}
