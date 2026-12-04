/**
 * Shrinks a receipt photo before it's sent to /api/ocr.
 *
 * Two reasons, both of which were breaking OCR in production:
 *
 *  1. Vercel rejects any request body over 4.5 MB at the infrastructure
 *     level (413 FUNCTION_PAYLOAD_TOO_LARGE — not something the route can
 *     raise). A modern phone camera easily produces a 4-12 MB JPEG, so
 *     photographing a receipt could fail before the handler ever ran.
 *  2. Upload time and Gemini's own processing both scale with the image, so
 *     a full-resolution photo is a large part of why OCR felt slow.
 *
 * prepareImageForOcr ONLY affects the copy handed to OCR. The Drive copy is
 * prepared separately by prepareFileForUpload below, which keeps the
 * original whenever it fits under the upload limit.
 *
 * MAX_EDGE is generous for the job: Gemini tiles vision input at far lower
 * resolution than this, and receipts are high-contrast text, so 1600px on
 * the long edge reads the same as the original while being roughly an order
 * of magnitude smaller.
 */
const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.85;

/** Image types worth re-encoding. PDFs and anything else pass through untouched. */
const DOWNSCALABLE_TYPES = ["image/jpeg", "image/png"];

/**
 * Whether `prepareImageForOcr` will try to shrink this file at all — pure, so
 * the decision is testable without a DOM. A PDF must never be re-encoded as
 * an image, and a file already under the threshold isn't worth the round trip
 * through a canvas.
 */
export function shouldDownscaleForOcr(file: { type: string; size: number }, thresholdBytes = 1_000_000): boolean {
  return DOWNSCALABLE_TYPES.includes(file.type) && file.size > thresholdBytes;
}

/**
 * Returns a smaller JPEG copy of `file` suitable for OCR, or the original
 * file when shrinking isn't applicable or fails for any reason.
 *
 * Never throws: OCR degrading to "send the original and hope it fits" is far
 * better than blocking capture entirely, and every failure path here is one
 * the browser can hit legitimately (no canvas support, a decode error, a
 * revoked bitmap).
 */
export async function prepareImageForOcr(file: File): Promise<File> {
  if (!shouldDownscaleForOcr(file)) return file;
  return (await reencodeAsJpeg(file, MAX_EDGE, JPEG_QUALITY)) ?? file;
}

/**
 * Re-encodes an image as a JPEG no larger than `maxEdge` on its long side.
 * Returns null when the browser can't do it or the result isn't smaller.
 * Never throws.
 */
async function reencodeAsJpeg(file: File, maxEdge: number, quality: number): Promise<File | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    // Already small enough in pixel terms (a big file that's simply a
    // low-compression scan) — re-encoding at full size still shrinks it.
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return null;
    }
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob || blob.size >= file.size) return null;

    return new File([blob], file.name.replace(/\.(png|jpe?g)$/i, "") + ".jpg", {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });
  } catch {
    return null;
  }
}

/**
 * Largest file sent to /api/upload and the other upload routes, with room
 * under Vercel's 4.5 MB request-body limit for the multipart envelope and
 * the other form fields.
 */
export const MAX_UPLOAD_BYTES = 4_000_000;

/**
 * Message for a file that can't be brought under MAX_UPLOAD_BYTES. Only a
 * PDF (or an image the browser couldn't shrink) gets here.
 */
export const FILE_TOO_LARGE_MESSAGE =
  "ไฟล์ใหญ่เกิน 4MB ระบบส่งขึ้น Google Drive ไม่ได้ — ถ้าเป็น PDF ลองบีบอัดไฟล์ หรือถ่ายรูปใบเสร็จแทน";

/**
 * What decides whether the Drive copy of a receipt gets re-encoded — pure,
 * so it's testable without a DOM. Files that already fit go up untouched;
 * only an image is ever re-encoded.
 */
export function uploadPlanFor(file: { type: string; size: number }): "as-is" | "shrink" | "too-large" {
  if (file.size <= MAX_UPLOAD_BYTES) return "as-is";
  return DOWNSCALABLE_TYPES.includes(file.type) ? "shrink" : "too-large";
}

/**
 * Returns the file to store in Drive as the receipt evidence.
 *
 * The original is kept whenever it fits. A phone photo is often 4-12 MB,
 * though, and Vercel rejects any request over 4.5 MB before our route runs —
 * so a receipt photographed on a recent phone simply could not be saved.
 * Those photos are re-encoded at high quality (3000 px long edge, still far
 * beyond what a receipt needs to stay legible), stepping down once if that
 * isn't enough. A PDF can't be shrunk here, so it throws with
 * FILE_TOO_LARGE_MESSAGE rather than failing later with an opaque 413.
 */
export async function prepareFileForUpload(file: File): Promise<File> {
  const plan = uploadPlanFor(file);
  if (plan === "as-is") return file;
  if (plan === "shrink") {
    for (const [edge, quality] of [[3000, 0.9], [2400, 0.85]] as const) {
      const smaller = await reencodeAsJpeg(file, edge, quality);
      if (smaller && smaller.size <= MAX_UPLOAD_BYTES) return smaller;
    }
  }
  throw new Error(FILE_TOO_LARGE_MESSAGE);
}
