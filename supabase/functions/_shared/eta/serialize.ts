// ETA «Document Serialization Approach» (sdk.invoicing.eta.gov.eg/document-serialization-approach), JSON flavour:
//  * property names in culture-invariant UPPER case, in double quotes;
//  * simple values in double quotes, taken exactly as they appear in the document (numbers as JSON writes them);
//  * an object → for each property: "NAME" + serialized value (recursively);
//  * an array → "NAME" once, then "NAME" + serialized element for every element.
// The text is hashed with SHA-256: the hex is a receipt's uuid (receipts) and what the issuer signs (invoices).
// Pure, no Deno / Node APIs except Web Crypto — shared by the edge function and the browser / tests.

export function etaSerialize(value: unknown): string {
  if (value === null || value === undefined) return '""';
  if (typeof value !== "object") return `"${scalarText(value)}"`;
  if (Array.isArray(value)) return value.map((v) => etaSerialize(v)).join("");
  let out = "";
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    const name = `"${key.toUpperCase()}"`;
    if (Array.isArray(v)) {
      out += name;
      for (const el of v) out += name + etaSerialize(el);
    } else {
      out += name + etaSerialize(v);
    }
  }
  return out;
}

/** a scalar exactly as JSON.stringify writes it, without the quotes of a string */
function scalarText(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v).slice(1, -1);
  return JSON.stringify(v);
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** round to the ETA's 5 decimals, without binary noise (0.1 + 0.2 → 0.3) */
export const r5 = (n: number): number => Math.round((n + Number.EPSILON) * 1e5) / 1e5;

/** "2026-12-04T13:05:00Z" — UTC, no milliseconds */
export function etaDateTime(d: string | Date): string {
  const t = typeof d === "string" ? new Date(d) : d;
  return t.toISOString().replace(/\.\d{3}Z$/, "Z");
}
