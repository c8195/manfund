export const MAX_VIDEO_PREVIEW_BYTES: 8388608;
export const MAX_VIDEO_DURATION_MS: 30000;
export const MAX_VIDEO_WIDTH: 1280;
export const MAX_VIDEO_HEIGHT: 720;
export const MAX_VIDEO_FPS: 60;
export const DISABLED_ISOBMFF_BRANDS: Set<string>;
export const DISABLED_VIDEO_CODECS: Set<string>;

export interface VideoProbeOptions {
  allowFfprobe?: boolean;
}

export interface VideoProbeResult {
  ok: boolean;
  reason: string | null;
  format: 'mp4' | 'mov' | 'webm' | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  frameRate: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  brands: string[];
}

export function inspectVideoPreview(
  buffer: Buffer | Uint8Array,
  mimeType: string,
  options?: VideoProbeOptions,
): VideoProbeResult;
