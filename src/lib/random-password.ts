import { randomInt } from "crypto";

// Server-only. No 0/O/1/l/I, so a password read aloud or retyped is not misread.
export const PASSWORD_CHARS =
  "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

/** Cryptographically random password ([HSLD-13-ST5]; was Math.random). */
export function randomPassword(length: number, chars = PASSWORD_CHARS): string {
  let result = "";
  for (let i = 0; i < length; i++) result += chars[randomInt(chars.length)];
  return result;
}
