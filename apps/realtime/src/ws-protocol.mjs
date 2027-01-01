import { createHash, randomBytes } from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
export const DEFAULT_MAX_PAYLOAD_BYTES = 1048576; // 1 MiB

export const WS_OPCODE = Object.freeze({
  CONTINUATION: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
});

const VALID_OPCODES = new Set([0x0, 0x1, 0x2, 0x8, 0x9, 0xa]);

function isValidCloseCode(code) {
  if (code >= 1000 && code <= 1014) {
    return code !== 1004 && code !== 1005 && code !== 1006;
  }
  return code >= 3000 && code <= 4999;
}

function decodeUtf8Fatal(buf) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return decoder.decode(buf);
}

/**
 * Compute RFC 6455 Sec-WebSocket-Accept header.
 */
export function computeWebSocketAccept(secWebSocketKey) {
  return createHash('sha1').update(`${secWebSocketKey}${WS_GUID}`).digest('base64');
}

/**
 * Encode an RFC 6455 frame supporting 7-bit, 16-bit, and 64-bit lengths and optional masking.
 */
export function encodeWsFrame({
  opcode = WS_OPCODE.TEXT,
  payload = Buffer.alloc(0),
  fin = true,
  mask = false,
  maskKey,
} = {}) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = body.length;
  const firstByte = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  const maskBit = mask ? 0x80 : 0x00;

  let header;
  if (len < 126) {
    header = Buffer.from([firstByte, maskBit | len]);
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = firstByte;
    header[1] = maskBit | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = firstByte;
    header[1] = maskBit | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  if (!mask) {
    return Buffer.concat([header, body]);
  }

  const key = maskKey ? Buffer.from(maskKey) : randomBytes(4);
  if (key.length !== 4) throw new Error('INVALID_MASK_KEY');
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i += 1) {
    masked[i] = body[i] ^ key[i & 3];
  }
  return Buffer.concat([header, key, masked]);
}

export function encodeWsTextFrame(text, options = {}) {
  const payload = Buffer.isBuffer(text) ? text : Buffer.from(String(text), 'utf8');
  return encodeWsFrame({ opcode: WS_OPCODE.TEXT, payload, fin: true, ...options });
}

export function encodeWsPingFrame(payload = Buffer.alloc(0), options = {}) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  if (body.length > 125) throw new Error('CONTROL_FRAME_TOO_LARGE');
  return encodeWsFrame({ opcode: WS_OPCODE.PING, payload: body, fin: true, ...options });
}

export function encodeWsPongFrame(payload = Buffer.alloc(0), options = {}) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  if (body.length > 125) throw new Error('CONTROL_FRAME_TOO_LARGE');
  return encodeWsFrame({ opcode: WS_OPCODE.PONG, payload: body, fin: true, ...options });
}

export function encodeWsCloseFrame(code = 1000, reason = '', options = {}) {
  if (code == null) {
    return encodeWsFrame({ opcode: WS_OPCODE.CLOSE, payload: Buffer.alloc(0), fin: true, ...options });
  }
  const fullReasonBuf = Buffer.from(String(reason || ''), 'utf8');
  let end = Math.min(fullReasonBuf.length, 123);
  if (fullReasonBuf.length > 123) {
    while (end > 0 && (fullReasonBuf[end] & 0xc0) === 0x80) {
      end -= 1;
    }
  }
  const reasonBuf = fullReasonBuf.subarray(0, end);
  const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
  payload.writeUInt16BE(code, 0);
  reasonBuf.copy(payload, 2);
  return encodeWsFrame({ opcode: WS_OPCODE.CLOSE, payload, fin: true, ...options });
}

/**
 * Clean-room incremental RFC 6455 frame parser.
 * Handles partial reads, coalesced frames, RSV!=0 -> 1002, unmasked client -> 1002,
 * 7/16/64-bit lengths up to maxPayloadBytes (exceeding -> 1009), fragmentation,
 * interleaved control frames, and fatal UTF-8 validation -> 1007.
 */
export class WsFrameParser {
  #buffer = Buffer.alloc(0);
  #fragments = [];
  #fragmentedOpcode = null;
  #fragmentedBytes = 0;
  #errored = false;

  constructor({ maxPayloadBytes = DEFAULT_MAX_PAYLOAD_BYTES, requireMasked = true } = {}) {
    this.maxPayloadBytes = maxPayloadBytes;
    this.requireMasked = requireMasked;
  }

  #fail(code, reason) {
    this.#errored = true;
    this.#buffer = Buffer.alloc(0);
    this.#fragments = [];
    this.#fragmentedOpcode = null;
    this.#fragmentedBytes = 0;
    return { code, reason };
  }

  push(chunk) {
    const frames = [];
    if (this.#errored) {
      return { frames, error: { code: 1002, reason: 'PARSER_CLOSED' } };
    }
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (incoming.length === 0) {
      return { frames, error: null };
    }
    this.#buffer = this.#buffer.length === 0 ? incoming : Buffer.concat([this.#buffer, incoming]);

    while (this.#buffer.length >= 2) {
      const b0 = this.#buffer[0];
      const b1 = this.#buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let length = b1 & 0x7f;

      if (rsv !== 0) {
        return { frames, error: this.#fail(1002, 'RSV_BITS_NONZERO') };
      }
      if (!VALID_OPCODES.has(opcode)) {
        return { frames, error: this.#fail(1002, 'UNKNOWN_OPCODE') };
      }
      if (this.requireMasked && !masked) {
        return { frames, error: this.#fail(1002, 'CLIENT_FRAME_UNMASKED') };
      }

      const isControl = (opcode & 0x08) !== 0;
      if (isControl && !fin) {
        return { frames, error: this.#fail(1002, 'FRAGMENTED_CONTROL_FRAME') };
      }
      if (isControl && length > 125) {
        return { frames, error: this.#fail(1002, 'CONTROL_FRAME_TOO_LARGE') };
      }

      let offset = 2;
      if (length === 126) {
        if (this.#buffer.length < 4) break;
        length = this.#buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.#buffer.length < 10) break;
        const bigLen = this.#buffer.readBigUInt64BE(2);
        if (bigLen > 0x7fffffffffffffffn) {
          return { frames, error: this.#fail(1002, 'INVALID_64BIT_LENGTH') };
        }
        if (bigLen > BigInt(this.maxPayloadBytes)) {
          return { frames, error: this.#fail(1009, 'PAYLOAD_TOO_LARGE') };
        }
        length = Number(bigLen);
        offset = 10;
      }

      if (length > this.maxPayloadBytes) {
        return { frames, error: this.#fail(1009, 'PAYLOAD_TOO_LARGE') };
      }

      const maskBytes = masked ? 4 : 0;
      if (this.#buffer.length < offset + maskBytes + length) {
        break;
      }

      let payload = Buffer.allocUnsafe(length);
      if (masked) {
        const keyOffset = offset;
        const dataOffset = offset + 4;
        for (let i = 0; i < length; i += 1) {
          payload[i] = this.#buffer[dataOffset + i] ^ this.#buffer[keyOffset + (i & 3)];
        }
      } else {
        this.#buffer.copy(payload, 0, offset, offset + length);
      }

      this.#buffer = this.#buffer.subarray(offset + maskBytes + length);

      if (isControl) {
        if (opcode === WS_OPCODE.PING) {
          frames.push({ type: 'ping', opcode, payload });
          continue;
        }
        if (opcode === WS_OPCODE.PONG) {
          frames.push({ type: 'pong', opcode, payload });
          continue;
        }
        // Close frame
        if (payload.length === 1) {
          return { frames, error: this.#fail(1002, 'INVALID_CLOSE_PAYLOAD') };
        }
        let code = 1005;
        let reason = '';
        if (payload.length >= 2) {
          code = payload.readUInt16BE(0);
          if (!isValidCloseCode(code)) {
            return { frames, error: this.#fail(1002, 'INVALID_CLOSE_CODE') };
          }
          if (payload.length > 2) {
            try {
              reason = decodeUtf8Fatal(payload.subarray(2));
            } catch {
              return { frames, error: this.#fail(1007, 'INVALID_CLOSE_REASON_UTF8') };
            }
          }
        }
        frames.push({ type: 'close', opcode, payload, code, reason });
        continue;
      }

      // Data frame (TEXT, BINARY, CONTINUATION)
      if (opcode === WS_OPCODE.CONTINUATION) {
        if (this.#fragmentedOpcode === null) {
          return { frames, error: this.#fail(1002, 'UNEXPECTED_CONTINUATION') };
        }
        if (this.#fragmentedBytes + payload.length > this.maxPayloadBytes) {
          return { frames, error: this.#fail(1009, 'FRAGMENTED_PAYLOAD_TOO_LARGE') };
        }
        this.#fragments.push(payload);
        this.#fragmentedBytes += payload.length;
        if (!fin) continue;

        const fullPayload = Buffer.concat(this.#fragments, this.#fragmentedBytes);
        const origOpcode = this.#fragmentedOpcode;
        this.#fragments = [];
        this.#fragmentedOpcode = null;
        this.#fragmentedBytes = 0;

        if (origOpcode === WS_OPCODE.TEXT) {
          let text;
          try {
            text = decodeUtf8Fatal(fullPayload);
          } catch {
            return { frames, error: this.#fail(1007, 'INVALID_UTF8') };
          }
          frames.push({ type: 'text', opcode: WS_OPCODE.TEXT, payload: fullPayload, text });
        } else {
          frames.push({ type: 'binary', opcode: WS_OPCODE.BINARY, payload: fullPayload });
        }
        continue;
      }

      // Start of new data message
      if (this.#fragmentedOpcode !== null) {
        return { frames, error: this.#fail(1002, 'FRAGMENT_IN_PROGRESS') };
      }

      if (!fin) {
        this.#fragmentedOpcode = opcode;
        this.#fragments = [payload];
        this.#fragmentedBytes = payload.length;
        continue;
      }

      if (opcode === WS_OPCODE.TEXT) {
        let text;
        try {
          text = decodeUtf8Fatal(payload);
        } catch {
          return { frames, error: this.#fail(1007, 'INVALID_UTF8') };
        }
        frames.push({ type: 'text', opcode: WS_OPCODE.TEXT, payload, text });
      } else {
        frames.push({ type: 'binary', opcode: WS_OPCODE.BINARY, payload });
      }
    }

    return { frames, error: null };
  }
}
