import { createHash, createPublicKey, createVerify, randomBytes, timingSafeEqual, verify } from 'node:crypto';

const DEFAULT_CBOR_MAX_DEPTH = 8;
const DEFAULT_CBOR_MAX_BYTES = 65536;
const DEFAULT_CBOR_MAX_COLLECTION = 512;
const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true });

function cborError(code) {
  const err = new Error(code);
  err.code = code;
  return err;
}

function readCborUint(buf, offset, ai) {
  if (ai < 24) return { value: ai, nextOffset: offset };
  if (ai === 24) {
    if (offset + 1 > buf.length) throw cborError('CBOR_TRUNCATED');
    return { value: buf[offset], nextOffset: offset + 1 };
  }
  if (ai === 25) {
    if (offset + 2 > buf.length) throw cborError('CBOR_TRUNCATED');
    return { value: buf.readUInt16BE(offset), nextOffset: offset + 2 };
  }
  if (ai === 26) {
    if (offset + 4 > buf.length) throw cborError('CBOR_TRUNCATED');
    return { value: buf.readUInt32BE(offset), nextOffset: offset + 4 };
  }
  if (ai === 27) {
    if (offset + 8 > buf.length) throw cborError('CBOR_TRUNCATED');
    const big = buf.readBigUInt64BE(offset);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw cborError('CBOR_INTEGER_OVERFLOW');
    return { value: Number(big), nextOffset: offset + 8 };
  }
  if (ai === 31) throw cborError('CBOR_INDEFINITE_UNSUPPORTED');
  throw cborError('CBOR_INVALID_ADDITIONAL_INFO');
}

function decodeCborAt(buf, offset, depth, limits) {
  if (depth > limits.maxDepth) throw cborError('CBOR_DEPTH_EXCEEDED');
  if (offset >= buf.length) throw cborError('CBOR_TRUNCATED');

  const initial = buf[offset++];
  const majorType = initial >> 5;
  const ai = initial & 0x1f;

  if (majorType === 0) {
    return readCborUint(buf, offset, ai);
  }
  if (majorType === 1) {
    const { value, nextOffset } = readCborUint(buf, offset, ai);
    const neg = -1 - value;
    if (!Number.isSafeInteger(neg)) throw cborError('CBOR_INTEGER_OVERFLOW');
    return { value: neg, nextOffset };
  }
  if (majorType === 2) {
    const { value: len, nextOffset } = readCborUint(buf, offset, ai);
    if (len > limits.maxBytes || nextOffset + len > buf.length) throw cborError('CBOR_TRUNCATED');
    return { value: Buffer.from(buf.subarray(nextOffset, nextOffset + len)), nextOffset: nextOffset + len };
  }
  if (majorType === 3) {
    const { value: len, nextOffset } = readCborUint(buf, offset, ai);
    if (len > limits.maxBytes || nextOffset + len > buf.length) throw cborError('CBOR_TRUNCATED');
    let text;
    try {
      text = utf8FatalDecoder.decode(buf.subarray(nextOffset, nextOffset + len));
    } catch {
      throw cborError('CBOR_INVALID_UTF8');
    }
    return { value: text, nextOffset: nextOffset + len };
  }
  if (majorType === 4) {
    const { value: count, nextOffset: start } = readCborUint(buf, offset, ai);
    if (count > limits.maxCollection) throw cborError('CBOR_COLLECTION_TOO_LARGE');
    if (depth + 1 > limits.maxDepth) throw cborError('CBOR_DEPTH_EXCEEDED');
    const items = [];
    let cursor = start;
    for (let i = 0; i < count; i++) {
      const item = decodeCborAt(buf, cursor, depth + 1, limits);
      items.push(item.value);
      cursor = item.nextOffset;
    }
    return { value: items, nextOffset: cursor };
  }
  if (majorType === 5) {
    const { value: count, nextOffset: start } = readCborUint(buf, offset, ai);
    if (count > limits.maxCollection) throw cborError('CBOR_COLLECTION_TOO_LARGE');
    if (depth + 1 > limits.maxDepth) throw cborError('CBOR_DEPTH_EXCEEDED');
    const map = new Map();
    let cursor = start;
    for (let i = 0; i < count; i++) {
      const keyRes = decodeCborAt(buf, cursor, depth + 1, limits);
      const valRes = decodeCborAt(buf, keyRes.nextOffset, depth + 1, limits);
      if (map.has(keyRes.value)) throw cborError('CBOR_DUPLICATE_MAP_KEY');
      map.set(keyRes.value, valRes.value);
      cursor = valRes.nextOffset;
    }
    return { value: map, nextOffset: cursor };
  }
  if (majorType === 6) {
    const { nextOffset: afterTag } = readCborUint(buf, offset, ai);
    return decodeCborAt(buf, afterTag, depth + 1, limits);
  }
  if (majorType === 7) {
    if (ai === 20) return { value: false, nextOffset: offset };
    if (ai === 21) return { value: true, nextOffset: offset };
    if (ai === 22) return { value: null, nextOffset: offset };
    if (ai === 23) return { value: undefined, nextOffset: offset };
    if (ai === 26) {
      if (offset + 4 > buf.length) throw cborError('CBOR_TRUNCATED');
      return { value: buf.readFloatBE(offset), nextOffset: offset + 4 };
    }
    if (ai === 27) {
      if (offset + 8 > buf.length) throw cborError('CBOR_TRUNCATED');
      return { value: buf.readDoubleBE(offset), nextOffset: offset + 8 };
    }
    if (ai === 31) throw cborError('CBOR_INDEFINITE_UNSUPPORTED');
    throw cborError('CBOR_UNSUPPORTED_SIMPLE');
  }
  throw cborError('CBOR_UNSUPPORTED_TYPE');
}

/**
 * Bounded clean-room CBOR decoder (RFC 8949 subset for WebAuthn attestation & COSE keys).
 */
export function decodeCborValue(
  input,
  {
    maxDepth = DEFAULT_CBOR_MAX_DEPTH,
    maxBytes = DEFAULT_CBOR_MAX_BYTES,
    maxCollection = DEFAULT_CBOR_MAX_COLLECTION,
    allowTrailing = false,
  } = {},
) {
  if (!Buffer.isBuffer(input) && !(input instanceof Uint8Array)) {
    throw cborError('CBOR_INVALID_INPUT');
  }
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length === 0) throw cborError('CBOR_TRUNCATED');
  const boundedDepth = Math.min(Number(maxDepth) || DEFAULT_CBOR_MAX_DEPTH, DEFAULT_CBOR_MAX_DEPTH);
  const boundedBytes = Math.min(Number(maxBytes) || DEFAULT_CBOR_MAX_BYTES, DEFAULT_CBOR_MAX_BYTES);
  if (buf.length > boundedBytes) throw cborError('CBOR_INPUT_TOO_LARGE');

  const res = decodeCborAt(buf, 0, 0, {
    maxDepth: boundedDepth,
    maxBytes: boundedBytes,
    maxCollection: Math.min(Number(maxCollection) || DEFAULT_CBOR_MAX_COLLECTION, DEFAULT_CBOR_MAX_COLLECTION),
  });
  if (!allowTrailing && res.nextOffset !== buf.length) {
    throw cborError('CBOR_TRAILING_BYTES');
  }
  return res.value;
}

function getCoseParam(mapOrObj, key) {
  if (mapOrObj instanceof Map) {
    if (mapOrObj.has(key)) return mapOrObj.get(key);
    return mapOrObj.get(String(key));
  }
  if (mapOrObj && typeof mapOrObj === 'object') {
    if (Object.hasOwn(mapOrObj, key)) return mapOrObj[key];
    const strKey = String(key);
    if (Object.hasOwn(mapOrObj, strKey)) return mapOrObj[strKey];
  }
  return undefined;
}

function asByteBuffer(val) {
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof Uint8Array) return Buffer.from(val.buffer, val.byteOffset, val.byteLength);
  return null;
}

/**
 * Parses a COSE public key (CBOR bytes, Map, or plain object) for ES256 (-7), RS256 (-257), or EdDSA (-8).
 */
export function parseCosePublicKey(coseMapOrBytes) {
  let coseMap = coseMapOrBytes;
  if (Buffer.isBuffer(coseMapOrBytes) || coseMapOrBytes instanceof Uint8Array) {
    coseMap = decodeCborValue(coseMapOrBytes);
  }
  if (!(coseMap instanceof Map) && (!coseMap || typeof coseMap !== 'object' || Array.isArray(coseMap))) {
    throw cborError('INVALID_COSE_KEY');
  }

  const kty = getCoseParam(coseMap, 1);
  const alg = getCoseParam(coseMap, 3);

  // ES256: EC2 (2), alg -7, crv P-256 (1), x (32B), y (32B)
  if (alg === -7) {
    const crv = getCoseParam(coseMap, -1);
    const x = asByteBuffer(getCoseParam(coseMap, -2));
    const y = asByteBuffer(getCoseParam(coseMap, -3));
    if (kty !== 2 || crv !== 1 || !x || !y || x.length !== 32 || y.length !== 32) {
      throw cborError('INVALID_COSE_EC2_KEY');
    }
    const keyObject = createPublicKey({
      key: { kty: 'EC', crv: 'P-256', x: x.toString('base64url'), y: y.toString('base64url') },
      format: 'jwk',
    });
    return {
      algorithm: 'ES256',
      keyObject,
      publicKeySpkiPem: keyObject.export({ type: 'spki', format: 'pem' }),
    };
  }

  // EdDSA: OKP (1), alg -8, crv Ed25519 (6), x (32B)
  if (alg === -8) {
    const crv = getCoseParam(coseMap, -1);
    const x = asByteBuffer(getCoseParam(coseMap, -2));
    if (kty !== 1 || crv !== 6 || !x || x.length !== 32) {
      throw cborError('INVALID_COSE_OKP_KEY');
    }
    const keyObject = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: x.toString('base64url') },
      format: 'jwk',
    });
    return {
      algorithm: 'EdDSA',
      keyObject,
      publicKeySpkiPem: keyObject.export({ type: 'spki', format: 'pem' }),
    };
  }

  // RS256: RSA (3), alg -257, n (-1), e (-2)
  if (alg === -257) {
    const n = asByteBuffer(getCoseParam(coseMap, -1));
    const e = asByteBuffer(getCoseParam(coseMap, -2));
    if (kty !== 3 || !n || !e || n.length < 128 || e.length === 0) {
      throw cborError('INVALID_COSE_RSA_KEY');
    }
    const keyObject = createPublicKey({
      key: { kty: 'RSA', n: n.toString('base64url'), e: e.toString('base64url') },
      format: 'jwk',
    });
    return {
      algorithm: 'RS256',
      keyObject,
      publicKeySpkiPem: keyObject.export({ type: 'spki', format: 'pem' }),
    };
  }

  throw cborError('UNSUPPORTED_COSE_ALGORITHM');
}

function formatAaguid(buf) {
  const hex = buf.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Checks whether an origin is allowlisted or a valid local loopback origin (with optional ephemeral port).
 */
export function isAllowedWebAuthnOrigin(origin, allowedOrigins = []) {
  if (typeof origin !== 'string' || !/^https?:\/\/[A-Za-z0-9._:-]+$/.test(origin)) {
    return false;
  }
  if (Array.isArray(allowedOrigins) && allowedOrigins.includes(origin)) {
    return true;
  }
  const loopbackMatch = /^https?:\/\/(127\.0\.0\.1|localhost)(?::(\d{1,5}))?$/.exec(origin);
  if (!loopbackMatch) return false;
  if (loopbackMatch[2] !== undefined) {
    const port = Number(loopbackMatch[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return true;
}

/**
 * Clean-room WebAuthn/Passkey ceremony helpers using Node built-in crypto (MF-005).
 */
export function issuePasskeyChallenge({ rpId, origin, allowedRpIds, allowedOrigins, ttlMs = 5 * 60 * 1000, now = Date.now() }) {
  if (!rpId || !/^https?:\/\/[A-Za-z0-9._:-]+$/.test(origin || '')) {
    throw new Error('INVALID_WEBAUTHN_RP');
  }
  if (Array.isArray(allowedRpIds) && !allowedRpIds.includes(rpId)) {
    throw new Error('INVALID_WEBAUTHN_RP_ID');
  }
  if (Array.isArray(allowedOrigins) && !isAllowedWebAuthnOrigin(origin, allowedOrigins)) {
    throw new Error('INVALID_WEBAUTHN_ORIGIN');
  }
  const challenge = randomBytes(32).toString('base64url');
  const challengeSha256 = createHash('sha256').update(challenge).digest();
  return {
    challenge,
    challengeSha256,
    rpId,
    origin,
    expiresAt: new Date(now + ttlMs).toISOString(),
  };
}

function verifyClientDataChallenge({ clientData, challenge, expectedChallengeSha256 }) {
  if (typeof clientData.challenge !== 'string') return { ok: false, reason: 'CHALLENGE_MISSING' };
  const actualHash = createHash('sha256').update(clientData.challenge).digest();
  const expectedBuf = Buffer.isBuffer(expectedChallengeSha256)
    ? expectedChallengeSha256
    : Buffer.from(String(expectedChallengeSha256), 'hex');
  if (actualHash.length !== expectedBuf.length || !timingSafeEqual(actualHash, expectedBuf)) {
    return { ok: false, reason: 'CHALLENGE_MISMATCH' };
  }
  if (challenge && clientData.challenge !== challenge) return { ok: false, reason: 'CHALLENGE_MISMATCH' };
  return { ok: true };
}

/**
 * Verifies a WebAuthn registration ceremony (webauthn.create) using clean-room CBOR + COSE decoding.
 */
export function verifyPasskeyRegistration({
  challenge,
  expectedChallengeSha256,
  expectedOrigin,
  expectedRpId,
  clientDataJson,
  attestationObjectBase64Url,
  requireUserVerification = false,
}) {
  const rawClientData = Buffer.isBuffer(clientDataJson)
    ? clientDataJson
    : Buffer.from(String(clientDataJson), 'utf8');
  let clientData;
  try {
    clientData = JSON.parse(rawClientData.toString('utf8'));
  } catch {
    return { ok: false, reason: 'INVALID_CLIENT_DATA' };
  }
  if (!clientData || typeof clientData !== 'object') return { ok: false, reason: 'INVALID_CLIENT_DATA' };
  if (clientData.type !== 'webauthn.create') return { ok: false, reason: 'INVALID_CEREMONY_TYPE' };
  if (clientData.origin !== expectedOrigin) return { ok: false, reason: 'ORIGIN_MISMATCH' };

  const chalCheck = verifyClientDataChallenge({ clientData, challenge, expectedChallengeSha256 });
  if (!chalCheck.ok) return chalCheck;

  let attestationBytes;
  try {
    attestationBytes = Buffer.isBuffer(attestationObjectBase64Url)
      ? attestationObjectBase64Url
      : Buffer.from(String(attestationObjectBase64Url || ''), 'base64url');
  } catch {
    return { ok: false, reason: 'INVALID_ATTESTATION_OBJECT' };
  }
  if (attestationBytes.length === 0) return { ok: false, reason: 'INVALID_ATTESTATION_OBJECT' };

  let attestation;
  try {
    attestation = decodeCborValue(attestationBytes);
  } catch (err) {
    return { ok: false, reason: err?.code || 'INVALID_ATTESTATION_CBOR' };
  }
  if (!(attestation instanceof Map)) return { ok: false, reason: 'INVALID_ATTESTATION_OBJECT' };

  const authBuf = asByteBuffer(attestation.get('authData'));
  if (!authBuf || authBuf.length < 55) return { ok: false, reason: 'AUTH_DATA_TOO_SHORT' };

  const rpIdHash = authBuf.subarray(0, 32);
  const expectedRpHash = createHash('sha256').update(expectedRpId).digest();
  if (!timingSafeEqual(rpIdHash, expectedRpHash)) return { ok: false, reason: 'RP_ID_MISMATCH' };

  const flags = authBuf[32];
  if ((flags & 0x01) === 0) return { ok: false, reason: 'USER_NOT_PRESENT' };
  if (requireUserVerification && (flags & 0x04) === 0) return { ok: false, reason: 'USER_NOT_VERIFIED' };
  if ((flags & 0x40) === 0) return { ok: false, reason: 'ATTESTED_CREDENTIAL_DATA_MISSING' };

  const signCount = authBuf.readUInt32BE(33);
  const aaguid = formatAaguid(authBuf.subarray(37, 53));
  const credIdLen = authBuf.readUInt16BE(53);
  if (credIdLen < 1 || 55 + credIdLen >= authBuf.length) {
    return { ok: false, reason: 'INVALID_CREDENTIAL_ID_LENGTH' };
  }
  const credentialId = authBuf.subarray(55, 55 + credIdLen).toString('base64url');
  if (credentialId.length < 16 || credentialId.length > 512) {
    return { ok: false, reason: 'INVALID_CREDENTIAL_ID_LENGTH' };
  }

  const hasExtensions = (flags & 0x80) !== 0;
  let parsedCose;
  try {
    const coseSlice = authBuf.subarray(55 + credIdLen);
    const decoded = decodeCborAt(coseSlice, 0, 0, {
      maxDepth: DEFAULT_CBOR_MAX_DEPTH,
      maxBytes: DEFAULT_CBOR_MAX_BYTES,
      maxCollection: DEFAULT_CBOR_MAX_COLLECTION,
    });
    if (!hasExtensions && decoded.nextOffset !== coseSlice.length) {
      return { ok: false, reason: 'CBOR_TRAILING_BYTES' };
    }
    if (hasExtensions) {
      decodeCborValue(coseSlice.subarray(decoded.nextOffset));
    }
    parsedCose = parseCosePublicKey(decoded.value);
  } catch (err) {
    return { ok: false, reason: err?.code || 'INVALID_COSE_KEY' };
  }

  return {
    ok: true,
    credentialId,
    publicKeySpkiPem: parsedCose.publicKeySpkiPem,
    algorithm: parsedCose.algorithm,
    signCount,
    aaguid,
    backedUp: (flags & 0x10) !== 0,
    deviceType: (flags & 0x08) !== 0 ? 'multiDevice' : 'singleDevice',
  };
}

export function verifyPasskeyAssertion({
  challenge,
  expectedChallengeSha256,
  expectedOrigin,
  expectedRpId,
  clientDataJson,
  authenticatorData,
  signatureBase64Url,
  publicKeySpkiPem,
  algorithm = 'ES256',
  previousSignCount = 0,
  requireUserVerification = false,
}) {
  const rawClientData = Buffer.isBuffer(clientDataJson)
    ? clientDataJson
    : Buffer.from(String(clientDataJson), 'utf8');
  let clientData;
  try {
    clientData = JSON.parse(rawClientData.toString('utf8'));
  } catch {
    return { ok: false, reason: 'INVALID_CLIENT_DATA' };
  }
  if (!clientData || typeof clientData !== 'object') return { ok: false, reason: 'INVALID_CLIENT_DATA' };
  if (clientData.type !== 'webauthn.get') return { ok: false, reason: 'INVALID_CEREMONY_TYPE' };
  if (clientData.origin !== expectedOrigin) return { ok: false, reason: 'ORIGIN_MISMATCH' };

  const chalCheck = verifyClientDataChallenge({ clientData, challenge, expectedChallengeSha256 });
  if (!chalCheck.ok) return chalCheck;

  const authBuf = Buffer.isBuffer(authenticatorData) ? authenticatorData : Buffer.from(String(authenticatorData || ''), 'base64url');
  if (authBuf.length < 37) return { ok: false, reason: 'AUTH_DATA_TOO_SHORT' };
  const rpIdHash = authBuf.subarray(0, 32);
  const expectedRpHash = createHash('sha256').update(expectedRpId).digest();
  if (!timingSafeEqual(rpIdHash, expectedRpHash)) return { ok: false, reason: 'RP_ID_MISMATCH' };
  const flags = authBuf[32];
  if ((flags & 0x01) === 0) return { ok: false, reason: 'USER_NOT_PRESENT' };
  if (requireUserVerification && (flags & 0x04) === 0) return { ok: false, reason: 'USER_NOT_VERIFIED' };

  // Authoritative signCount parsed directly from authenticatorData bytes 33..36 (never caller param)
  const parsedSignCount = authBuf.readUInt32BE(33);
  const signCountMonotonic =
    (previousSignCount === 0 && parsedSignCount >= 0) ||
    (previousSignCount > 0 && parsedSignCount > previousSignCount);
  if (!signCountMonotonic) {
    return { ok: false, reason: 'SIGN_COUNT_REGRESSION' };
  }

  const clientHash = createHash('sha256').update(rawClientData).digest();
  const signedPayload = Buffer.concat([authBuf, clientHash]);
  const sigBuf = Buffer.from(String(signatureBase64Url || ''), 'base64url');

  let sigOk = false;
  try {
    if (algorithm === 'EdDSA') {
      sigOk = verify(null, signedPayload, publicKeySpkiPem, sigBuf);
    } else if (algorithm === 'RS256' || algorithm === 'ES256') {
      const verifyAlg = algorithm === 'RS256' ? 'RSA-SHA256' : 'SHA256';
      const verifier = createVerify(verifyAlg);
      verifier.update(signedPayload);
      verifier.end();
      sigOk = verifier.verify(publicKeySpkiPem, sigBuf);
    } else {
      return { ok: false, reason: 'UNSUPPORTED_ALGORITHM' };
    }
  } catch {
    return { ok: false, reason: 'SIGNATURE_INVALID' };
  }
  if (!sigOk) return { ok: false, reason: 'SIGNATURE_INVALID' };
  return { ok: true, nextSignCount: Math.max(previousSignCount, parsedSignCount), userVerified: (flags & 0x04) !== 0 };
}

/**
 * Clean-room PKCE S256 verifier helper (mobile/desktop/web code exchange).
 */
export function verifyPkceCodeVerifier(codeVerifier, expectedChallenge) {
  if (typeof codeVerifier !== 'string' || codeVerifier.length < 43 || codeVerifier.length > 128) return false;
  if (typeof expectedChallenge !== 'string' || expectedChallenge.length < 43) return false;
  const computed = createHash('sha256').update(codeVerifier).digest('base64url');
  const a = Buffer.from(computed);
  const b = Buffer.from(expectedChallenge);
  return a.length === b.length && timingSafeEqual(a, b);
}
