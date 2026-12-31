// The self-hosted human check for public forms: the browser must
// find a nonce whose SHA-256 with the server's salt starts with
// `difficulty` zero bits. That costs a person's phone a moment and a bot
// sending thousands of messages real work, with no third-party script,
// no cookie and nothing added to the Content Security Policy.
//
// Shared by the form island (which solves) and the server (which checks),
// so it uses only WebCrypto, which both have. Pure: no database here.

/** Harder than this takes too long on an older phone. */
export const MAX_DIFFICULTY = 24;

function checkDifficulty(difficulty: number): void {
  if (
    !Number.isInteger(difficulty) ||
    difficulty < 0 ||
    difficulty > MAX_DIFFICULTY
  ) {
    throw new RangeError(
      `Proof-of-work difficulty is a whole number from 0 to ${MAX_DIFFICULTY}, not ${difficulty}`
    );
  }
}

const encoder = new TextEncoder();

async function hash(salt: string, nonce: number): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`${salt}:${nonce}`)
  );
  return new Uint8Array(digest);
}

/** How many zero bits `bytes` starts with, most significant first. */
export function leadingZeroBits(bytes: Uint8Array): number {
  let bits = 0;
  for (const byte of bytes) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(byte) - 24;
  }
  return bits;
}

/** Whether `nonce` proves the work for `salt` at `difficulty`. */
export async function verifyProofOfWork(proof: {
  salt: string;
  difficulty: number;
  nonce: number;
}): Promise<boolean> {
  checkDifficulty(proof.difficulty);
  if (!Number.isSafeInteger(proof.nonce) || proof.nonce < 0) return false;
  return (
    leadingZeroBits(await hash(proof.salt, proof.nonce)) >= proof.difficulty
  );
}

/**
 * How many hashes to ask for at once. One at a time, Safari spends nearly
 * all of its time waiting for the next to start, and a person who only
 * wants a sign-in code waits with it.
 */
const AT_ONCE = 64;

/**
 * The first nonce that proves the work for `salt` at `difficulty`. Each
 * group of tries is awaited, so the page stays responsive; `signal` stops it.
 */
export async function solveProofOfWork(challenge: {
  salt: string;
  difficulty: number;
  signal?: AbortSignal;
}): Promise<number> {
  checkDifficulty(challenge.difficulty);
  for (let first = 0; ; first += AT_ONCE) {
    challenge.signal?.throwIfAborted();
    const digests = await Promise.all(
      Array.from({ length: AT_ONCE }, (_, i) => hash(challenge.salt, first + i))
    );
    const found = digests.findIndex(
      (digest) => leadingZeroBits(digest) >= challenge.difficulty
    );
    if (found !== -1) return first + found;
  }
}
