/**
 * Server-side error logging that never dumps a whole error object.
 *
 * Google API errors carry the failed request — including its body — so
 * `console.error(context, err)` printed whatever was being written: a
 * payee's 13-digit national ID number, receipt details, sometimes a URL
 * with a token. Only the parts needed to diagnose a failure are logged:
 * the message (with keys and ID numbers masked), the HTTP status and code.
 */
export function logError(context: string, err: unknown): void {
  const e = err as { message?: unknown; status?: unknown; code?: unknown; response?: { status?: unknown } } | null;
  const message = typeof e?.message === "string" ? e.message : String(err);
  const status = e?.response?.status ?? e?.status;
  const code = e?.code;
  console.error(
    context,
    JSON.stringify({ message: redactSecrets(message).slice(0, 500), status, code })
  );
}

/** Masks API keys, bearer tokens and 13-digit Thai national ID numbers. */
export function redactSecrets(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "AIza***")
    .replace(/(key|access_token|token)=([^&\s"']+)/gi, "$1=***")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/g, "Bearer ***")
    .replace(/\b\d[\s-]?\d{4}[\s-]?\d{5}[\s-]?\d{2}[\s-]?\d\b/g, "[เลขบัตร]");
}
