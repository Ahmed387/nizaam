// e-invoice v1.0 (I = invoice, C = credit note) from one outbox document (public._eta_doc_source, migration 0326).
// Invoice lines: salesTotal = quantity × amountEGP; netTotal = salesTotal − discount.amount; T1 = netTotal × rate / 100;
// total = netTotal + T1. Header: totalSalesAmount = Σ salesTotal, totalDiscountAmount = Σ discount, netAmount = Σ netTotal,
// taxTotals per tax type, totalAmount = Σ total − extraDiscountAmount (0). The document is signed by the issuer
// (CAdES-BES over the serialized text, signatureType "I") by the USB agent or the online HSM before it is submitted.
import { etaDateTime, etaSerialize, sha256Hex } from "./serialize.ts";
import { etaLineCalcs, type EtaSource } from "./receipt.ts";

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";
const clean = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => !blank(v))) as T;

export function buildInvoiceDocument(src: EtaSource): Record<string, unknown> {
  const { lines, rate } = etaLineCalcs(src);
  const a = src.seller.address ?? {};
  const b = src.buyer ?? {};
  const buyerType = (b.type ?? "B").toUpperCase();
  const doc: Record<string, unknown> = {
    issuer: {
      address: clean({
        branchID: src.seller.branch_code || "0", country: "EG", governate: a.governate, regionCity: a.region_city,
        street: a.street, buildingNumber: a.building_number, postalCode: a.postal_code, floor: a.floor, room: a.room,
        landmark: a.landmark, additionalInformation: a.additional_info,
      }),
      type: "B", id: src.seller.rin ?? "", name: src.seller.name ?? "",
    },
    receiver: clean({
      address: clean({ country: "EG", governate: b.governate, regionCity: b.region_city, street: b.street, buildingNumber: b.building_number }),
      type: ["B", "P", "F"].includes(buyerType) ? buyerType : "B", id: b.id, name: b.name,
    }),
    documentType: src.kind === "credit_note" ? "C" : "I",
    documentTypeVersion: "1.0",
    dateTimeIssued: etaDateTime(src.issued_at),
    taxpayerActivityCode: src.seller.activity_code ?? "",
    internalID: String(src.number ?? src.id).slice(0, 50),
    invoiceLines: lines.map((l) => {
      const line: Record<string, unknown> = {
        description: String(l.src.description).replace(/"/g, "'").slice(0, 500),
        itemType: (l.src.item_type ?? "EGS").toUpperCase() === "GS1" ? "GS1" : "EGS",
        itemCode: l.src.item_code ?? "",
        unitType: l.src.unit_type || "EA",
        quantity: Number(l.src.quantity),
        internalCode: String(l.src.internal_code).slice(0, 50),
        salesTotal: l.totalSale,
        total: l.total,
        valueDifference: 0,
        totalTaxableFees: 0,
        netTotal: l.netSale,
        itemsDiscount: 0,
        unitValue: { currencySold: "EGP", amountEGP: l.unitPrice },
        discount: { rate: 0, amount: l.commercial },
        taxableItems: rate > 0 ? [{ taxType: "T1", amount: l.tax, subType: src.vat.subtype || "V009", rate }] : [],
      };
      return line;
    }),
    totalDiscountAmount: round5(lines.reduce((s, l) => s + l.commercial, 0)),
    totalSalesAmount: round5(lines.reduce((s, l) => s + l.totalSale, 0)),
    netAmount: round5(lines.reduce((s, l) => s + l.netSale, 0)),
    taxTotals: rate > 0 ? [{ taxType: "T1", amount: round5(lines.reduce((s, l) => s + l.tax, 0)) }] : [],
    totalAmount: round5(lines.reduce((s, l) => s + l.total, 0)),
    extraDiscountAmount: 0,
    totalItemsDiscountAmount: 0,
  };
  if (src.kind === "credit_note" && src.reference_uuid) doc.references = [src.reference_uuid];
  return doc;
}

const round5 = (n: number) => Math.round((n + Number.EPSILON) * 1e5) / 1e5;

/** what the issuer signs: the serialized document (no signatures) and its SHA-256 */
export async function invoiceSigningInput(doc: Record<string, unknown>): Promise<{ serialized: string; sha256: string }> {
  const { signatures: _drop, ...rest } = doc as Record<string, unknown>;
  const serialized = etaSerialize(rest);
  return { serialized, sha256: await sha256Hex(serialized) };
}

/** the document as it is submitted, with the issuer's CAdES-BES signature */
export function signedInvoice(doc: Record<string, unknown>, signatureBase64: string): Record<string, unknown> {
  return { ...doc, signatures: [{ signatureType: "I", value: signatureBase64 }] };
}

const PORTAL = { prod: "https://invoicing.eta.gov.eg", preprod: "https://preprod.invoicing.eta.gov.eg" } as const;
/** the portal page of a submitted invoice */
export function invoicePortalLink(env: string, uuid: string, longId: string): string {
  const portal = PORTAL[(env === "prod" ? "prod" : "preprod") as keyof typeof PORTAL];
  return `${portal}/print/documents/${uuid}/share/${longId}`;
}
