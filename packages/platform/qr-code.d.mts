export const QR_MAX_BYTES: 213;

export interface QrMatrixResult {
  version: number;
  size: number;
  ecc: 'M';
  mask: number;
  modules: boolean[][];
}

export interface QrSvgOptions {
  margin?: number;
  moduleSize?: number;
  title?: string;
  darkColor?: string;
  lightColor?: string;
}

export interface QrSvgResult {
  svg: string;
  size: number;
  version: number;
  ecc: 'M';
}

export function encodeQrMatrix(text: unknown): QrMatrixResult;
export function encodeQrSvg(text: unknown, options?: QrSvgOptions): QrSvgResult;
