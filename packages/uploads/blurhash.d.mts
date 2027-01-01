export function isValidBlurHash(blurhash: unknown): blurhash is string;

export function encodeBlurHash(
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  componentX?: number,
  componentY?: number,
): string;

export function decodeBlurHash(
  blurhash: string,
  width: number,
  height: number,
  punch?: number,
): Uint8ClampedArray;
