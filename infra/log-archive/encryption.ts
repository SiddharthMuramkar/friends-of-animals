import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = Buffer.from("FOA1");
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const NONCE_END = VERSION.length + NONCE_BYTES;
const TAG_END = NONCE_END + TAG_BYTES;

export function archiveEncryptionKey(value: string | undefined): Buffer {
  if (value === undefined || !/^[\da-f]{64}$/i.test(value)) {
    throw new Error("ARCHIVE_ENCRYPTION_KEY must be a 32-byte hex key.");
  }
  return Buffer.from(value, "hex");
}

/** Version, nonce, authentication tag, ciphertext. The object key is authenticated. */
export function encryptArchiveBatch(
  body: Uint8Array,
  key: Buffer,
  objectKey: string
): Buffer {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(objectKey));
  const encrypted = Buffer.concat([cipher.update(body), cipher.final()]);
  return Buffer.concat([VERSION, nonce, cipher.getAuthTag(), encrypted]);
}

export function decryptArchiveBatch(
  envelope: Buffer,
  key: Buffer,
  objectKey: string
): Buffer {
  if (
    envelope.length <= TAG_END ||
    !envelope.subarray(0, VERSION.length).equals(VERSION)
  ) {
    throw new Error("Invalid archive envelope.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    envelope.subarray(VERSION.length, NONCE_END)
  );
  decipher.setAAD(Buffer.from(objectKey));
  decipher.setAuthTag(envelope.subarray(NONCE_END, TAG_END));
  return Buffer.concat([
    decipher.update(envelope.subarray(TAG_END)),
    decipher.final(),
  ]);
}
