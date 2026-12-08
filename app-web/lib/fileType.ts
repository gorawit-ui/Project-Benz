/**
 * What a file actually is, from its first bytes — never from the name or the
 * Content-Type the browser (or an attacker) sent. Upload routes used to pass
 * any file to Drive with whatever MIME type was claimed, and the drive-file
 * proxy then served it back from the app's own domain: an uploaded .html
 * file ran as script in a colleague's session (stored XSS).
 */
export type AllowedMime = "image/jpeg" | "image/png" | "application/pdf";

export function sniffMime(bytes: Uint8Array): AllowedMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-") return "application/pdf";
  return null;
}

export const RECEIPT_TYPES: AllowedMime[] = ["image/jpeg", "image/png", "application/pdf"];
export const IMAGE_TYPES: AllowedMime[] = ["image/jpeg", "image/png"];

/** MIME types the drive-file proxy will serve; anything else is refused. */
export function isServableMime(mime: string): mime is AllowedMime {
  return (RECEIPT_TYPES as string[]).includes(mime);
}
