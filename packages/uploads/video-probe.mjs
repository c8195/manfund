import { spawnSync } from 'node:child_process';

export const MAX_VIDEO_PREVIEW_BYTES = 8 * 1024 * 1024;
export const MAX_VIDEO_DURATION_MS = 30_000;
export const MAX_VIDEO_WIDTH = 1280;
export const MAX_VIDEO_HEIGHT = 720;
export const MAX_VIDEO_FPS = 60;

export const DISABLED_ISOBMFF_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'avif',
  'avis',
  'mif1',
  'msf1',
]);

export const DISABLED_VIDEO_CODECS = new Set([
  'hevc',
  'hvc1',
  'hev1',
  'av01',
  'h265',
  'x265',
  'v_av1',
  'v_mpegh/iso/hevc',
]);

const DISABLED_MIME_TYPES = new Set([
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
  'image/avif',
  'image/avif-sequence',
  'video/hevc',
  'video/h265',
]);

const ISOBMFF_CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts']);

function failProbe(reason, partial = {}) {
  return {
    ok: false,
    reason,
    format: partial.format ?? null,
    width: partial.width ?? null,
    height: partial.height ?? null,
    durationMs: partial.durationMs ?? null,
    frameRate: partial.frameRate ?? null,
    videoCodec: partial.videoCodec ?? null,
    audioCodec: partial.audioCodec ?? null,
    brands: partial.brands ?? [],
  };
}

function normalizeCodecName(raw) {
  const token = String(raw ?? '').trim().toLowerCase();
  if (!token) return null;
  if (token === 'avc1' || token === 'avc3' || token === 'v_mpeg4/iso/avc' || token === 'h264') return 'h264';
  if (token === 'hvc1' || token === 'hev1' || token === 'hevc' || token === 'v_mpegh/iso/hevc' || token === 'h265') return 'hevc';
  if (token === 'av01' || token === 'av1' || token === 'v_av1') return 'av01';
  if (token === 'vp08' || token === 'vp8' || token === 'v_vp8') return 'vp8';
  if (token === 'vp09' || token === 'vp9' || token === 'v_vp9') return 'vp9';
  if (token === 'mp4v') return 'mp4v';
  if (token === 'mp4a' || token === 'aac') return 'aac';
  if (token === 'opus' || token === 'a_opus') return 'opus';
  if (token === 'a_vorbis' || token === 'vorbis') return 'vorbis';
  if (token === 'ac-3' || token === 'ac3') return 'ac3';
  if (token === 'flac' || token === 'a_flac') return 'flac';
  return token;
}

function isDisabledCodec(raw) {
  if (!raw) return false;
  const lower = String(raw).trim().toLowerCase();
  const normalized = normalizeCodecName(lower);
  return DISABLED_VIDEO_CODECS.has(lower) || (normalized !== null && DISABLED_VIDEO_CODECS.has(normalized));
}

function iterIsoBmffBoxes(buf, start, end, onBox) {
  let offset = start;
  let count = 0;
  while (offset + 8 <= end && count < 4096) {
    count++;
    const size32 = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    let headerSize = 8;
    let boxEnd;
    if (size32 === 1) {
      if (offset + 16 > end) break;
      const size64 = Number(buf.readBigUInt64BE(offset + 8));
      if (!Number.isFinite(size64) || size64 < 16) break;
      headerSize = 16;
      boxEnd = Math.min(end, offset + size64);
    } else if (size32 === 0) {
      boxEnd = end;
    } else {
      if (size32 < 8) break;
      boxEnd = Math.min(end, offset + size32);
    }
    const payloadStart = offset + headerSize;
    if (payloadStart > boxEnd) break;
    const stop = onBox({ type, start: offset, payloadStart, end: boxEnd });
    if (stop === true) return;
    if (boxEnd <= offset) break;
    offset = boxEnd;
  }
}

function parseIsoBmff(buf, mimeType) {
  if (buf.length < 12 || buf.subarray(4, 8).toString('ascii') !== 'ftyp') {
    return null;
  }

  let format = mimeType === 'video/quicktime' ? 'mov' : 'mp4';
  const brands = [];
  let hasMoov = false;
  let mvhdDurationMs = null;
  let invalidTimescale = false;
  let disabledBrand = false;
  let disabledCodec = null;
  let videoWidth = null;
  let videoHeight = null;
  let videoCodec = null;
  let audioCodec = null;
  let frameRate = null;

  function inspectTrak(trakStart, trakEnd) {
    let handlerType = null;
    let tkhdWidth = null;
    let tkhdHeight = null;
    let mdhdTimescale = null;
    let mdhdDurationMs = null;
    let trackCodec = null;
    let trackFps = null;

    function walkTrak(start, end, depth) {
      if (depth > 8) return;
      iterIsoBmffBoxes(buf, start, end, ({ type, payloadStart, end: boxEnd }) => {
        const len = boxEnd - payloadStart;
        if (type === 'tkhd' && len >= 4) {
          const version = buf[payloadStart];
          if (version === 0 && len >= 84) {
            tkhdWidth = Math.round(buf.readUInt32BE(payloadStart + 76) / 65536);
            tkhdHeight = Math.round(buf.readUInt32BE(payloadStart + 80) / 65536);
          } else if (version === 1 && len >= 96) {
            tkhdWidth = Math.round(buf.readUInt32BE(payloadStart + 88) / 65536);
            tkhdHeight = Math.round(buf.readUInt32BE(payloadStart + 92) / 65536);
          }
        } else if (type === 'hdlr' && len >= 12) {
          handlerType = buf.subarray(payloadStart + 8, payloadStart + 12).toString('ascii');
        } else if (type === 'mdhd' && len >= 4) {
          const version = buf[payloadStart];
          if (version === 0 && len >= 20) {
            const timescale = buf.readUInt32BE(payloadStart + 12);
            const duration = buf.readUInt32BE(payloadStart + 16);
            if (timescale === 0) {
              invalidTimescale = true;
              return true;
            }
            mdhdTimescale = timescale;
            mdhdDurationMs = Math.round((duration / timescale) * 1000);
          } else if (version === 1 && len >= 32) {
            const timescale = buf.readUInt32BE(payloadStart + 20);
            const duration = Number(buf.readBigUInt64BE(payloadStart + 24));
            if (timescale === 0) {
              invalidTimescale = true;
              return true;
            }
            mdhdTimescale = timescale;
            mdhdDurationMs = Math.round((duration / timescale) * 1000);
          }
        } else if (type === 'stsd' && len >= 16) {
          const entryCount = buf.readUInt32BE(payloadStart + 4);
          let entryOffset = payloadStart + 8;
          for (let e = 0; e < Math.min(entryCount, 16) && entryOffset + 8 <= boxEnd; e++) {
            const entrySize = buf.readUInt32BE(entryOffset);
            const fourcc = buf.subarray(entryOffset + 4, entryOffset + 8).toString('ascii').toLowerCase();
            if (isDisabledCodec(fourcc)) {
              disabledCodec = fourcc;
              return true;
            }
            if (!trackCodec) {
              trackCodec = normalizeCodecName(fourcc);
            }
            if (entrySize < 8) break;
            entryOffset += entrySize;
          }
        } else if (type === 'stts' && len >= 8) {
          const entryCount = buf.readUInt32BE(payloadStart + 4);
          let pos = payloadStart + 8;
          let totalSamples = 0;
          let totalTicks = 0;
          for (let i = 0; i < Math.min(entryCount, 4096) && pos + 8 <= boxEnd; i++) {
            const sampleCount = buf.readUInt32BE(pos);
            const sampleDelta = buf.readUInt32BE(pos + 4);
            totalSamples += sampleCount;
            totalTicks += sampleCount * sampleDelta;
            pos += 8;
          }
          if (totalSamples > 0 && totalTicks > 0 && mdhdTimescale && mdhdTimescale > 0) {
            trackFps = Number(((totalSamples * mdhdTimescale) / totalTicks).toFixed(3));
          }
        } else if (ISOBMFF_CONTAINERS.has(type)) {
          walkTrak(payloadStart, boxEnd, depth + 1);
        }
        return false;
      });
    }

    walkTrak(trakStart, trakEnd, 0);
    if (disabledCodec || invalidTimescale) return;

    const isVideoTrack =
      handlerType === 'vide' ||
      (handlerType === null && tkhdWidth !== null && tkhdHeight !== null && tkhdWidth > 0 && tkhdHeight > 0);

    if (isVideoTrack) {
      if (tkhdWidth !== null && tkhdHeight !== null && tkhdWidth > 0 && tkhdHeight > 0) {
        videoWidth = tkhdWidth;
        videoHeight = tkhdHeight;
      }
      if (trackCodec) videoCodec = trackCodec;
      if (trackFps !== null) frameRate = trackFps;
      if (mvhdDurationMs === null && mdhdDurationMs !== null) {
        mvhdDurationMs = mdhdDurationMs;
      }
    } else if (handlerType === 'soun' && trackCodec && !audioCodec) {
      audioCodec = trackCodec;
    }
  }

  iterIsoBmffBoxes(buf, 0, buf.length, ({ type, payloadStart, end: boxEnd }) => {
    const len = boxEnd - payloadStart;
    if (type === 'ftyp' && len >= 8) {
      const majorBrand = buf.subarray(payloadStart, payloadStart + 4).toString('ascii').toLowerCase();
      brands.push(majorBrand);
      if (majorBrand === 'qt  ') format = 'mov';
      if (DISABLED_ISOBMFF_BRANDS.has(majorBrand)) {
        disabledBrand = true;
        return true;
      }
      for (let off = payloadStart + 8; off + 4 <= boxEnd; off += 4) {
        const compat = buf.subarray(off, off + 4).toString('ascii').toLowerCase();
        brands.push(compat);
        if (DISABLED_ISOBMFF_BRANDS.has(compat)) {
          disabledBrand = true;
          return true;
        }
      }
    } else if (type === 'moov') {
      hasMoov = true;
      iterIsoBmffBoxes(buf, payloadStart, boxEnd, ({ type: childType, payloadStart: cStart, end: cEnd }) => {
        const cLen = cEnd - cStart;
        if (childType === 'mvhd' && cLen >= 4) {
          const version = buf[cStart];
          if (version === 0 && cLen >= 20) {
            const timescale = buf.readUInt32BE(cStart + 12);
            const duration = buf.readUInt32BE(cStart + 16);
            if (timescale === 0) {
              invalidTimescale = true;
              return true;
            }
            mvhdDurationMs = Math.round((duration / timescale) * 1000);
          } else if (version === 1 && cLen >= 32) {
            const timescale = buf.readUInt32BE(cStart + 20);
            const duration = Number(buf.readBigUInt64BE(cStart + 24));
            if (timescale === 0) {
              invalidTimescale = true;
              return true;
            }
            mvhdDurationMs = Math.round((duration / timescale) * 1000);
          }
        } else if (childType === 'trak') {
          inspectTrak(cStart, cEnd);
          if (disabledCodec || invalidTimescale) return true;
        }
        return false;
      });
    }
    return disabledBrand || disabledCodec !== null || invalidTimescale;
  });

  if (disabledBrand) {
    return failProbe('UNSUPPORTED_MEDIA_FORMAT_DISABLED', { format, brands });
  }
  if (disabledCodec) {
    return failProbe('UNSUPPORTED_VIDEO_CODEC', { format, videoCodec: disabledCodec, brands });
  }
  if (invalidTimescale) {
    return failProbe('INVALID_VIDEO_TIMESCALE', { format, brands });
  }
  if (!hasMoov) {
    return failProbe('INVALID_VIDEO_CONTAINER', { format, brands });
  }

  return {
    ok: true,
    reason: null,
    format,
    width: videoWidth,
    height: videoHeight,
    durationMs: mvhdDurationMs,
    frameRate,
    videoCodec,
    audioCodec,
    brands,
  };
}

function readEbmlVintId(buf, offset, end) {
  if (offset >= end) return null;
  const first = buf[offset];
  if (first === 0) return null;
  let width = 1;
  let mask = 0x80;
  while (width <= 4 && (first & mask) === 0) {
    width++;
    mask >>= 1;
  }
  if (width > 4 || offset + width > end) return null;
  let id = 0;
  for (let i = 0; i < width; i++) {
    id = (id * 256) + buf[offset + i];
  }
  return { id, nextOffset: offset + width };
}

function readEbmlVintSize(buf, offset, end) {
  if (offset >= end) return null;
  const first = buf[offset];
  if (first === 0) return null;
  let width = 1;
  let mask = 0x80;
  while (width <= 8 && (first & mask) === 0) {
    width++;
    mask >>= 1;
  }
  if (width > 8 || offset + width > end) return null;
  let value = first & (mask - 1);
  let allOnes = value === (mask - 1);
  for (let i = 1; i < width; i++) {
    const b = buf[offset + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  return { size: allOnes ? null : value, nextOffset: offset + width };
}

function readEbmlUint(buf, start, end) {
  let val = 0;
  for (let i = start; i < end; i++) {
    val = val * 256 + buf[i];
  }
  return val;
}

function readEbmlFloat(buf, start, end) {
  const len = end - start;
  if (len === 4) return buf.readFloatBE(start);
  if (len === 8) return buf.readDoubleBE(start);
  return null;
}

function iterEbmlElements(buf, start, end, onElement) {
  let offset = start;
  let count = 0;
  while (offset < end && count < 4096) {
    count++;
    const idInfo = readEbmlVintId(buf, offset, end);
    if (!idInfo) break;
    const sizeInfo = readEbmlVintSize(buf, idInfo.nextOffset, end);
    if (!sizeInfo) break;
    const payloadStart = sizeInfo.nextOffset;
    const payloadEnd = sizeInfo.size === null ? end : Math.min(end, payloadStart + sizeInfo.size);
    const stop = onElement({ id: idInfo.id, payloadStart, end: payloadEnd });
    if (stop === true) return;
    if (payloadEnd <= offset) break;
    offset = payloadEnd;
  }
}

function parseWebm(buf) {
  if (buf.length < 4 || buf[0] !== 0x1a || buf[1] !== 0x45 || buf[2] !== 0xdf || buf[3] !== 0xa3) {
    return null;
  }

  let docType = null;
  let timecodeScale = 1_000_000;
  let rawDuration = null;
  let width = null;
  let height = null;
  let videoCodec = null;
  let audioCodec = null;
  let frameRate = null;
  let disabledCodec = null;
  let hasSegment = false;

  iterEbmlElements(buf, 0, buf.length, ({ id, payloadStart, end }) => {
    if (id === 0x1a45dfa3) {
      iterEbmlElements(buf, payloadStart, end, ({ id: cid, payloadStart: cStart, end: cEnd }) => {
        if (cid === 0x4282) {
          docType = buf.subarray(cStart, cEnd).toString('ascii').replace(/\0+$/, '').toLowerCase();
        }
        return false;
      });
    } else if (id === 0x18538067) {
      hasSegment = true;
      iterEbmlElements(buf, payloadStart, end, ({ id: sid, payloadStart: sStart, end: sEnd }) => {
        if (sid === 0x1549a966) {
          // Info
          iterEbmlElements(buf, sStart, sEnd, ({ id: iid, payloadStart: iStart, end: iEnd }) => {
            if (iid === 0x2ad7b1) {
              const scale = readEbmlUint(buf, iStart, iEnd);
              if (scale > 0) timecodeScale = scale;
            } else if (iid === 0x4489) {
              rawDuration = readEbmlFloat(buf, iStart, iEnd);
            }
            return false;
          });
        } else if (sid === 0x1654ae6b) {
          // Tracks
          iterEbmlElements(buf, sStart, sEnd, ({ id: tid, payloadStart: tStart, end: tEnd }) => {
            if (tid === 0xae) {
              let trackType = null;
              let codecId = null;
              let defaultDurationNs = null;
              let pxW = null;
              let pxH = null;
              iterEbmlElements(buf, tStart, tEnd, ({ id: eid, payloadStart: eStart, end: eEnd }) => {
                if (eid === 0x83) {
                  trackType = readEbmlUint(buf, eStart, eEnd);
                } else if (eid === 0x86) {
                  codecId = buf.subarray(eStart, eEnd).toString('ascii').replace(/\0+$/, '');
                } else if (eid === 0x23e383) {
                  defaultDurationNs = readEbmlUint(buf, eStart, eEnd);
                } else if (eid === 0xe0) {
                  iterEbmlElements(buf, eStart, eEnd, ({ id: vid, payloadStart: vStart, end: vEnd }) => {
                    if (vid === 0xb0) pxW = readEbmlUint(buf, vStart, vEnd);
                    else if (vid === 0xba) pxH = readEbmlUint(buf, vStart, vEnd);
                    return false;
                  });
                }
                return false;
              });
              if (codecId && isDisabledCodec(codecId)) {
                disabledCodec = codecId;
                return true;
              }
              if (trackType === 1) {
                if (pxW !== null && pxH !== null) {
                  width = pxW;
                  height = pxH;
                }
                if (codecId) videoCodec = normalizeCodecName(codecId);
                if (defaultDurationNs && defaultDurationNs > 0) {
                  frameRate = Number((1_000_000_000 / defaultDurationNs).toFixed(3));
                }
              } else if (trackType === 2 && codecId && !audioCodec) {
                audioCodec = normalizeCodecName(codecId);
              }
            }
            return disabledCodec !== null;
          });
        }
        return disabledCodec !== null;
      });
    }
    return disabledCodec !== null;
  });

  if (disabledCodec) {
    return failProbe('UNSUPPORTED_VIDEO_CODEC', { format: 'webm', videoCodec: disabledCodec });
  }
  if (!hasSegment || (docType && docType !== 'webm')) {
    return failProbe('INVALID_VIDEO_CONTAINER', { format: 'webm' });
  }

  const durationMs =
    rawDuration !== null && Number.isFinite(rawDuration) && rawDuration >= 0
      ? Math.round((rawDuration * timecodeScale) / 1_000_000)
      : null;

  return {
    ok: true,
    reason: null,
    format: 'webm',
    width,
    height,
    durationMs,
    frameRate,
    videoCodec,
    audioCodec,
    brands: [],
  };
}

function tryFfprobe(buf, ffprobeBin) {
  try {
    const res = spawnSync(
      ffprobeBin,
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', '-i', 'pipe:0'],
      {
        input: buf,
        timeout: 5000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      },
    );
    if (res.status !== 0 || !res.stdout || !res.stdout.length) {
      return null;
    }
    const data = JSON.parse(res.stdout.toString('utf8'));
    const streams = Array.isArray(data?.streams) ? data.streams : [];
    const video = streams.find(s => s?.codec_type === 'video');
    const audio = streams.find(s => s?.codec_type === 'audio');
    if (!video) return failProbe('MISSING_VIDEO_STREAM');
    if (isDisabledCodec(video.codec_name) || isDisabledCodec(video.codec_tag_string)) {
      return failProbe('UNSUPPORTED_VIDEO_CODEC', { videoCodec: String(video.codec_name ?? video.codec_tag_string) });
    }
    let frameRate = null;
    const rateStr = String(video.avg_frame_rate || video.r_frame_rate || '');
    const frac = /^(\d+)\/(\d+)$/.exec(rateStr);
    if (frac && Number(frac[2]) > 0) {
      frameRate = Number((Number(frac[1]) / Number(frac[2])).toFixed(3));
    }
    const durSec = Number(video.duration ?? data?.format?.duration);
    const durationMs = Number.isFinite(durSec) && durSec >= 0 ? Math.round(durSec * 1000) : null;
    return {
      ok: true,
      reason: null,
      format: String(data?.format?.format_name ?? '').includes('webm') ? 'webm' : 'mp4',
      width: Number.isInteger(video.width) ? video.width : null,
      height: Number.isInteger(video.height) ? video.height : null,
      durationMs,
      frameRate,
      videoCodec: normalizeCodecName(video.codec_name),
      audioCodec: audio ? normalizeCodecName(audio.codec_name) : null,
      brands: [],
    };
  } catch {
    return null;
  }
}

export function inspectVideoPreview(buffer, mimeType, { allowFfprobe = true } = {}) {
  const bytes = Buffer.isBuffer(buffer)
    ? buffer
    : buffer instanceof Uint8Array
      ? Buffer.from(buffer)
      : null;

  if (!bytes || bytes.length === 0) {
    return failProbe('EMPTY_VIDEO');
  }

  const normalizedMime = String(mimeType ?? '').split(';')[0].trim().toLowerCase();
  if (DISABLED_MIME_TYPES.has(normalizedMime)) {
    return failProbe('UNSUPPORTED_MEDIA_FORMAT_DISABLED');
  }

  if (bytes.length > MAX_VIDEO_PREVIEW_BYTES) {
    return failProbe('VIDEO_SIZE_EXCEEDED');
  }

  const ffprobeBin = allowFfprobe ? String(process.env.MANFUND_FFPROBE_BIN ?? '').trim() : '';
  let parsed = ffprobeBin ? tryFfprobe(bytes, ffprobeBin) : null;

  if (!parsed) {
    parsed = parseIsoBmff(bytes, normalizedMime) ?? parseWebm(bytes);
  }

  if (!parsed) {
    return failProbe('INVALID_VIDEO_CONTAINER');
  }
  if (!parsed.ok) {
    return parsed;
  }

  if (parsed.videoCodec && isDisabledCodec(parsed.videoCodec)) {
    return failProbe('UNSUPPORTED_VIDEO_CODEC', parsed);
  }
  if (parsed.width === null || parsed.height === null || parsed.width <= 0 || parsed.height <= 0) {
    return failProbe('INVALID_VIDEO_DIMENSIONS', parsed);
  }
  if (parsed.width > MAX_VIDEO_WIDTH || parsed.height > MAX_VIDEO_HEIGHT) {
    return failProbe('VIDEO_DIMENSIONS_EXCEEDED', parsed);
  }
  if (parsed.durationMs === null || parsed.durationMs < 0) {
    return failProbe('INVALID_VIDEO_DURATION', parsed);
  }
  if (parsed.durationMs > MAX_VIDEO_DURATION_MS) {
    return failProbe('VIDEO_DURATION_EXCEEDED', parsed);
  }
  if (parsed.frameRate !== null && parsed.frameRate > MAX_VIDEO_FPS) {
    return failProbe('VIDEO_FPS_EXCEEDED', parsed);
  }

  return parsed;
}
