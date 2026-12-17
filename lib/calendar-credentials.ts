import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const algorithm = "aes-256-gcm";
const version = "v1";
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function keyAndContext(
  keyHex: string, businessId: string, provider: "icloud" | "google",
): { key: Buffer; context: Buffer } {
  if (!/^[0-9a-f]{64}$/i.test(keyHex)) {
    throw new Error("Calendar encryption key must be 32 bytes encoded as hexadecimal.");
  }
  if (!uuidPattern.test(businessId)) {
    throw new Error("A valid business ID is required.");
  }
  return {
    key: Buffer.from(keyHex, "hex"),
    context: Buffer.from(`${provider}-calendar:${businessId.toLowerCase()}`, "utf8"),
  };
}

export function encryptCalendarCredential(
  credential: string,
  keyHex: string,
  businessId: string,
  provider: "icloud" | "google" = "icloud",
): string {
  if (!credential) throw new Error("A calendar credential is required.");
  const { key, context } = keyAndContext(keyHex, businessId, provider);
  const nonce = randomBytes(12);
  const cipher = createCipheriv(algorithm, key, nonce);
  cipher.setAAD(context);
  const encrypted = Buffer.concat([cipher.update(credential, "utf8"), cipher.final()]);
  return [version, nonce.toString("hex"), cipher.getAuthTag().toString("hex"), encrypted.toString("hex")].join(".");
}

export function decryptCalendarCredential(
  value: string,
  keyHex: string,
  businessId: string,
  provider: "icloud" | "google" = "icloud",
): string {
  const { key, context } = keyAndContext(keyHex, businessId, provider);
  const [format, nonceHex, tagHex, ciphertextHex, ...extra] = value.split(".");
  if (
    extra.length > 0 ||
    format !== version ||
    !/^[0-9a-f]{24}$/i.test(nonceHex ?? "") ||
    !/^[0-9a-f]{32}$/i.test(tagHex ?? "") ||
    !/^(?:[0-9a-f]{2})+$/i.test(ciphertextHex ?? "")
  ) {
    throw new Error("Invalid encrypted calendar credential.");
  }
  const decipher = createDecipheriv(algorithm, key, Buffer.from(nonceHex, "hex"));
  decipher.setAAD(context);
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextHex, "hex")),
    decipher.final(),
  ]).toString("utf8");
}
