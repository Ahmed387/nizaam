import { describe, it, expect } from "vitest";
import { etaSerialize, sha256Hex, r5, etaDateTime } from "../../../supabase/functions/_shared/eta/serialize";
import { buildReceipt, etaLineCalcs, etaProblems, receiptQr, type EtaSource } from "../../../supabase/functions/_shared/eta/receipt";
import { buildInvoiceDocument, invoiceSigningInput, signedInvoice } from "../../../supabase/functions/_shared/eta/invoice";

const src = (over: Partial<EtaSource> = {}): EtaSource => ({
  id: "o1", kind: "receipt", source_table: "invoices", number: "IN50231", issued_at: "2026-12-04T12:00:00Z", env: "preprod",
  seller: { rin: "123456789", name: "A & N", activity_code: "4649", branch_code: "0",
    address: { governate: "أسيوط", region_city: "ديروط", street: "شارع شلبى", building_number: "1" } },
  buyer: { type: null, id: null, name: "زبون", mobile: "0100" },
  buyer_id_threshold: 150000,
  vat: { mode: "included", rate: 14, subtype: "V009" },
  invoice_discount: 0,
  lines: [{ internal_code: "1105", description: "غسالة", item_type: "EGS", item_code: "EG-123456789-1105", unit_type: "EA", quantity: 1, unit_price: 11400, discount: 0 }],
  payment_method: "C", reference_uuid: null, old_uuid: null,
  pos: { id: "p1", serial: "POS-1", name: "كاشير", last_uuid: "" },
  ...over,
});

describe("ETA serialization (official approach)", () => {
  it("upper-cases names, quotes values, repeats array names", () => {
    const s = etaSerialize({ a: "x", n: 1.5, items: [{ q: 2 }, { q: 3 }], o: { k: "v" } });
    expect(s).toBe('"A""x""N""1.5""ITEMS""ITEMS""Q""2""ITEMS""Q""3""O""K""v"');
  });
  it("keeps numbers as JSON writes them and Arabic as is", () => {
    expect(etaSerialize({ v: 0.3, t: "غسالة" })).toBe('"V""0.3""T""غسالة"');
  });
  it("sha256 hex is 64 lowercase characters", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("r5 rounds to 5 decimals without noise; dates are UTC without ms", () => {
    expect(r5(0.1 + 0.2)).toBe(0.3);
    expect(r5(10000 / 1.14)).toBe(8771.92982);
    expect(etaDateTime("2026-12-04T14:05:07.123+02:00")).toBe("2026-12-04T12:05:07Z");
  });
});

describe("receipt money", () => {
  it("VAT included: 11,400 → 10,000 + 1,400", () => {
    const { lines } = etaLineCalcs(src());
    expect(lines[0].unitPrice).toBe(10000);
    expect(lines[0].tax).toBe(1400);
    expect(lines[0].total).toBe(11400);
  });
  it("line discount and invoice discount both lower the VAT base, total = what the customer paid", () => {
    const s = src({
      invoice_discount: 300,
      lines: [
        { internal_code: "1", description: "أ", item_code: "X", quantity: 2, unit_price: 5700, discount: 200 },
        { internal_code: "2", description: "ب", item_code: "Y", quantity: 1, unit_price: 2280, discount: 0 },
      ],
    });
    const { lines } = etaLineCalcs(s);
    const total = lines.reduce((a, l) => a + l.total, 0);
    expect(Math.abs(total - (11400 - 200 + 2280 - 300))).toBeLessThan(0.05);
    for (const l of lines) expect(Math.abs(l.total - (l.netSale + l.tax))).toBeLessThan(0.00001);
  });
  it("no VAT mode has no tax", () => {
    const { lines, rate } = etaLineCalcs(src({ vat: { mode: "none", rate: 14, subtype: "V009" } }));
    expect(rate).toBe(0);
    expect(lines[0].total).toBe(11400);
  });
});

describe("receipt problems", () => {
  it("a complete receipt has none", () => expect(etaProblems(src())).toEqual([]));
  it("names the item without a code, the missing POS and address", () => {
    const p = etaProblems(src({ pos: null, seller: { ...src().seller, address: { governate: "أسيوط" } },
      lines: [{ internal_code: "77", description: "مروحة", item_code: null, quantity: 1, unit_price: 100, discount: 0 }] }));
    expect(p.join(" | ")).toContain("مروحة");
    expect(p.join(" | ")).toContain("نقطة بيع");
    expect(p.join(" | ")).toContain("عنوان الفرع");
  });
  it("a big sale to a person needs his national id", () => {
    const p = etaProblems(src({ lines: [{ internal_code: "1", description: "تكييف", item_code: "X", quantity: 10, unit_price: 20000, discount: 0 }] }));
    expect(p.some((t) => t.includes("الرقم القومي"))).toBe(true);
  });
  it("a return needs the original receipt", () => {
    expect(etaProblems(src({ kind: "return_receipt" })).some((t) => t.includes("الأصلي"))).toBe(true);
  });
});

describe("building a receipt", () => {
  it("uuid = sha256 of the receipt with an empty uuid; chained to the previous one", async () => {
    const { receipt, uuid } = await buildReceipt(src(), "f".repeat(64));
    expect(uuid).toMatch(/^[0-9a-f]{64}$/);
    const h = receipt.header as Record<string, unknown>;
    expect(h.uuid).toBe(uuid);
    expect(h.previousUUID).toBe("f".repeat(64));
    const again = await sha256Hex(etaSerialize({ ...receipt, header: { ...h, uuid: "" } }));
    expect(again).toBe(uuid);
  });
  it("totals add up and the document type is right", async () => {
    const { receipt, totalAmount } = await buildReceipt(src(), "");
    expect(totalAmount).toBe(11400);
    expect(receipt.netAmount).toBe(10000);
    expect((receipt.taxTotals as any)[0]).toEqual({ taxType: "T1", amount: 1400 });
    expect((receipt.documentType as any).receiptType).toBe("s");
    expect((receipt.seller as any).deviceSerialNumber).toBe("POS-1");
    expect((receipt.buyer as any).type).toBe("P");
  });
  it("a return receipt is «r» and names the sale's uuid", async () => {
    const { receipt } = await buildReceipt(src({ kind: "return_receipt", reference_uuid: "a".repeat(64) }), "");
    expect((receipt.documentType as any).receiptType).toBe("r");
    expect((receipt.header as any).referenceUUID).toBe("a".repeat(64));
  });
  it("QR link follows the ETA format", () => {
    expect(receiptQr("prod", "a".repeat(64), "2026-12-04T12:00:00Z", 11400, "123456789"))
      .toBe(`https://invoicing.eta.gov.eg/receipts/search/${"a".repeat(64)}/share/2026-12-04T12:00:00Z#Total:11400.000,IssuerRIN:123456789`);
  });
});

describe("e-invoice document", () => {
  const inv = src({ kind: "invoice", buyer: { type: "B", id: "987654321", name: "شركة النور", governate: "القاهرة", region_city: "مدينة نصر", street: "عباس العقاد", building_number: "5" } });
  it("builds an invoice with lines and totals", () => {
    const d = buildInvoiceDocument(inv);
    expect(d.documentType).toBe("I");
    expect((d.receiver as any).id).toBe("987654321");
    expect(d.totalAmount).toBe(11400);
    expect(d.netAmount).toBe(10000);
    expect((d.invoiceLines as any)[0].unitValue).toEqual({ currencySold: "EGP", amountEGP: 10000 });
  });
  it("a credit note refers to the invoice", () => {
    const d = buildInvoiceDocument({ ...inv, kind: "credit_note", reference_uuid: "b".repeat(64) });
    expect(d.documentType).toBe("C");
    expect(d.references).toEqual(["b".repeat(64)]);
  });
  it("the signing input ignores signatures; the signed document carries the issuer signature", async () => {
    const d = buildInvoiceDocument(inv);
    const a = await invoiceSigningInput(d);
    const signed = signedInvoice(d, "MIAG" + "A".repeat(200));
    const b = await invoiceSigningInput(signed);
    expect(a.sha256).toBe(b.sha256);
    expect((signed.signatures as any)[0].signatureType).toBe("I");
  });
});
