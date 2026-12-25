export const ROLE_ORDER = ['werewolf', 'seer', 'witch', 'hunter', 'bodyguard', 'cupid', 'villager'];
export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 20;
export const TOKEN_VERSION = 1;

const FORBIDDEN_URL_WORDS = ['werewolf', 'villager', 'seer', 'witch', 'hunter', 'bodyguard', 'cupid', 'wolf'];
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const TOKEN_BYTE_LEN = 8;
const TOKEN_STR_LEN = 11; // 8 bytes -> ceil(64 / 6) = 11 base64url chars

function getCrypto() {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error('crypto.getRandomValues is required');
  }
  return c;
}

export function randomBytes(length) {
  const buf = new Uint8Array(length);
  getCrypto().getRandomValues(buf);
  return buf;
}

export function randomUint32() {
  const buf = new Uint32Array(1);
  getCrypto().getRandomValues(buf);
  return buf[0];
}

/**
 * Unbiased Fisher-Yates shuffle using crypto.getRandomValues with rejection sampling.
 */
export function shuffleUnbiased(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const range = i + 1;
    const limit = Math.floor(0x100000000 / range) * range;
    let rand = randomUint32();
    while (rand >= limit) {
      rand = randomUint32();
    }
    const j = rand % range;
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function encodeBase64Url(bytes) {
  let out = '';
  let bitBuf = 0;
  let bitLen = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    bitBuf = (bitBuf << 8) | bytes[i];
    bitLen += 8;
    while (bitLen >= 6) {
      bitLen -= 6;
      out += B64_ALPHABET[(bitBuf >> bitLen) & 0x3f];
    }
  }
  if (bitLen > 0) {
    out += B64_ALPHABET[(bitBuf << (6 - bitLen)) & 0x3f];
  }
  return out;
}

function decodeBase64Url(str, expectedByteLen) {
  if (typeof str !== 'string' || str.length === 0) return null;
  const expectedStrLen = Math.ceil((expectedByteLen * 8) / 6);
  if (str.length !== expectedStrLen) return null;

  const out = new Uint8Array(expectedByteLen);
  let bitBuf = 0;
  let bitLen = 0;
  let outIdx = 0;

  for (let i = 0; i < str.length; i += 1) {
    const val = B64_ALPHABET.indexOf(str[i]);
    if (val === -1) return null;
    bitBuf = (bitBuf << 6) | val;
    bitLen += 6;
    if (bitLen >= 8) {
      bitLen -= 8;
      if (outIdx >= expectedByteLen) return null;
      out[outIdx] = (bitBuf >> bitLen) & 0xff;
      outIdx += 1;
    }
  }

  // Remaining padding bits must be zero so trailing-bit tampering is rejected
  if (bitLen > 0 && (bitBuf & ((1 << bitLen) - 1)) !== 0) {
    return null;
  }
  if (outIdx !== expectedByteLen) return null;
  return out;
}

function crc16(bytes, length) {
  let crc = 0xffff;
  for (let i = 0; i < length; i += 1) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

export function containsRoleWord(text) {
  const lower = String(text || '').toLowerCase();
  return FORBIDDEN_URL_WORDS.some((w) => lower.includes(w));
}

function isLegacyProtoToken(token) {
  // Detect legacy 8-char prototype tokens (no version byte) as unsupported_version
  const bytes = decodeBase64Url(token, 6);
  if (!bytes) return false;
  const [s0, s1, b2, b3, b4, b5] = bytes;
  const roleIdx = b2 ^ s0 ^ 0x5a;
  const seat = b3 ^ s1 ^ 0xa5;
  const total = b4 ^ ((s0 + s1) & 0xff) ^ 0x3c;
  const expected = ((s0 * 7 + s1 * 13 + roleIdx * 31 + seat * 17 + total * 19) & 0xff) ^ 0x6e;
  return (
    b5 === expected &&
    roleIdx >= 0 &&
    roleIdx < ROLE_ORDER.length &&
    total >= MIN_PLAYERS &&
    total <= MAX_PLAYERS &&
    seat >= 1 &&
    seat <= total
  );
}

/**
 * Simple link obfuscation with version byte and 16-bit checksum.
 * Keeps role names out of casual glances in the URL; not cryptographic encryption.
 */
export function encodeSeatTokenWithVersion(version, { roleKey, seat, total }) {
  const roleIdx = ROLE_ORDER.indexOf(roleKey);
  if (roleIdx === -1) throw new Error(`Unknown role: ${roleKey}`);
  if (!Number.isInteger(version) || version < 0 || version > 255) {
    throw new Error(`Invalid version: ${version}`);
  }
  if (!Number.isInteger(total) || total < MIN_PLAYERS || total > MAX_PLAYERS) {
    throw new Error(`Invalid total: ${total}`);
  }
  if (!Number.isInteger(seat) || seat < 1 || seat > total) {
    throw new Error(`Invalid seat: ${seat}`);
  }

  for (let attempt = 0; attempt < 64; attempt += 1) {
    const salt = randomBytes(2);
    const s0 = salt[0];
    const s1 = salt[1];
    const payload = new Uint8Array(TOKEN_BYTE_LEN);
    payload[0] = version;
    payload[1] = s0;
    payload[2] = s1;
    payload[3] = roleIdx ^ s0 ^ 0x5a;
    payload[4] = seat ^ s1 ^ 0xa5;
    payload[5] = total ^ ((s0 + s1) & 0xff) ^ 0x3c;
    const sum = crc16(payload, 6);
    payload[6] = (sum >> 8) & 0xff;
    payload[7] = sum & 0xff;

    const token = encodeBase64Url(payload);
    if (token.length === TOKEN_STR_LEN && !containsRoleWord(token)) {
      return token;
    }
  }
  throw new Error('Failed to generate obfuscated token');
}

export function encodeSeatToken({ roleKey, seat, total }) {
  return encodeSeatTokenWithVersion(TOKEN_VERSION, { roleKey, seat, total });
}

export function decodeSeatToken(token) {
  if (typeof token !== 'string' || token.length === 0) {
    return { ok: false, error: 'invalid' };
  }

  if (token.length === 8 && isLegacyProtoToken(token)) {
    return { ok: false, error: 'unsupported_version', version: 0 };
  }

  const bytes = decodeBase64Url(token, TOKEN_BYTE_LEN);
  if (!bytes) {
    return { ok: false, error: 'invalid' };
  }

  const expectedSum = crc16(bytes, 6);
  const actualSum = (bytes[6] << 8) | bytes[7];
  if (actualSum !== expectedSum) {
    return { ok: false, error: 'invalid' };
  }

  const version = bytes[0];
  if (version !== TOKEN_VERSION) {
    return { ok: false, error: 'unsupported_version', version };
  }

  const s0 = bytes[1];
  const s1 = bytes[2];
  const roleIdx = bytes[3] ^ s0 ^ 0x5a;
  const seat = bytes[4] ^ s1 ^ 0xa5;
  const total = bytes[5] ^ ((s0 + s1) & 0xff) ^ 0x3c;

  if (roleIdx < 0 || roleIdx >= ROLE_ORDER.length) {
    return { ok: false, error: 'invalid' };
  }
  if (total < MIN_PLAYERS || total > MAX_PLAYERS) {
    return { ok: false, error: 'invalid' };
  }
  if (seat < 1 || seat > total) {
    return { ok: false, error: 'invalid' };
  }

  return {
    ok: true,
    version,
    roleKey: ROLE_ORDER[roleIdx],
    seat,
    total,
  };
}

export function parseSeatHash(input) {
  const str = String(input || '');
  const hashIdx = str.indexOf('#');
  if (hashIdx === -1) {
    return { present: false, token: null };
  }
  const fragment = str.slice(hashIdx + 1);
  const match = fragment.match(/(?:^|&)c=([^&#?\s]*)/);
  if (!match) {
    return { present: false, token: null };
  }
  return { present: true, token: match[1] };
}
