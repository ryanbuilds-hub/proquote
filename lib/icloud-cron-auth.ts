import { timingSafeEqual } from "node:crypto";

export function isAuthorizedIcloudCron(header: string | null, secret: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(secret) || !header?.startsWith("Bearer ")) return false;
  const provided = header.slice("Bearer ".length);
  if (!/^[0-9a-f]{64}$/i.test(provided)) return false;
  return timingSafeEqual(Buffer.from(provided, "hex"), Buffer.from(secret, "hex"));
}
