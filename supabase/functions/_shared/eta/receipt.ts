// e-receipt v1.2 (sale «s» / return «r») from one outbox document as public._eta_doc_source gives it (migration 0326).
// Calculations follow sdk.invoicing.eta.gov.eg/main-calculations (±0.5 tolerance, 5 decimals):
//   totalSale = quantity × unitPrice; netSale = totalSale − commercial discounts; T1 = netSale × rate / 100;
//   total = netSale + T1; netAmount = Σ netSale; totalAmount = Σ total.
// Our prices: «included» = the price already carries VAT (we take it out), «invoice» = the invoice's own VAT on top,
// «none» = no tax lines. The invoice-level discount is spread over the lines (by their value) as a commercial discount,
// so the VAT base is the price after every discount — the same as on our invoice.
import { etaDateTime, etaSerialize, r5, sha256Hex } from "./serialize.ts";

export type EtaAddress = {
  governate?: string | null; region_city?: string | null; street?: string | null; building_number?: string | null;
  postal_code?: string | null; floor?: string | null; room?: string | null; landmark?: string | null; additional_info?: string | null;
};
export type EtaLineSource = {
  internal_code: string; description: string; item_type?: string | null; item_code?: string | null; unit_type?: string | null;
  quantity: number; unit_price: number; discount: number;
};
export type EtaSource = {
  id: string; kind: "receipt" | "return_receipt" | "invoice" | "credit_note"; source_table: string; number: string | null;
  issued_at: string; env: "preprod" | "prod";
  seller: { rin: string | null; name: string | null; activity_code: string | null; branch_code: string | null; address: EtaAddress };
  buyer: { type?: string | null; id?: string | null; name?: string | null; mobile?: string | null } & EtaAddress;
  buyer_id_threshold: number;
  vat: { mode: "included" | "invoice" | "none"; rate: number; subtype: string };
  invoice_discount: number;
  lines: EtaLineSource[];
  payment_method: string;
  reference_uuid: string | null;
  old_uuid: string | null;
  pos: { id: string; serial: string; name: string; last_uuid: string } | null;
};

export type EtaLineCalc = {
  src: EtaLineSource; unitPrice: number; totalSale: number; commercial: number; netSale: number; tax: number; total: number;
};

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";

/** the money of every line and of the whole document, in the ETA's terms */
export function etaLineCalcs(src: Pick<EtaSource, "lines" | "vat" | "invoice_discount">): { lines: EtaLineCalc[]; rate: number } {
  const rate = src.vat.mode === "none" ? 0 : Number(src.vat.rate) || 0;
  const factor = src.vat.mode === "included" ? 1 + rate / 100 : 1;
  const gross = src.lines.map((l) => Number(l.quantity) * Number(l.unit_price) - (Number(l.discount) || 0));
  const sum = gross.reduce((s, g) => s + g, 0);
  const extra = Math.max(0, Number(src.invoice_discount) || 0);
  let left = extra;
  const lines = src.lines.map((l, i) => {
    // the invoice discount by line value; the last line takes the rest so the shares add up exactly
    const share = i === src.lines.length - 1 ? left : sum > 0 ? r5((extra * gross[i]) / sum) : 0;
    left = r5(left - share);
    const unitPrice = r5(Number(l.unit_price) / factor);
    const totalSale = r5(Number(l.quantity) * unitPrice);
    const commercial = r5(((Number(l.discount) || 0) + share) / factor);
    const netSale = r5(totalSale - commercial);
    const tax = r5((netSale * rate) / 100);
    return { src: l, unitPrice, totalSale, commercial, netSale, tax, total: r5(netSale + tax) };
  });
  return { lines, rate };
}

/** what stops this document from going — in words for the owner (empty = ready) */
export function etaProblems(src: EtaSource): string[] {
  const p: string[] = [];
  const isReceipt = src.kind === "receipt" || src.kind === "return_receipt";
  if (blank(src.seller.rin)) p.push("رقم التسجيل الضريبي للشركة غير مسجل في الإعدادات");
  if (blank(src.seller.name)) p.push("اسم الشركة في المنظومة غير مسجل في الإعدادات");
  if (blank(src.seller.activity_code)) p.push("كود النشاط غير مسجل في الإعدادات");
  const a = src.seller.address ?? {};
  if (blank(a.governate) || blank(a.region_city) || blank(a.street) || blank(a.building_number)) p.push("عنوان الفرع ناقص في الإعدادات");
  if (isReceipt && !src.pos) p.push("لا توجد نقطة بيع مسجلة لهذا الفرع");
  if (!src.lines.length) p.push("المستند ليس فيه أصناف");
  for (const l of src.lines) {
    if (blank(l.item_code)) p.push(`الصنف «${l.description}» (كود ${l.internal_code}) ليس له كود في المنظومة`);
    if (!(Number(l.quantity) > 0)) p.push(`كمية الصنف «${l.description}» يجب أن تكون أكبر من صفر`);
  }
  const total = etaLineCalcs(src).lines.reduce((s, l) => s + l.total, 0);
  const t = (src.buyer?.type ?? "P").toUpperCase();
  if (t === "B" && blank(src.buyer?.id)) p.push("المشتري شركة ولا يوجد رقم تسجيله الضريبي");
  if (t === "P" && total >= Number(src.buyer_id_threshold || 150000) && blank(src.buyer?.id))
    p.push(`قيمة المستند ${Math.round(total).toLocaleString("en-US")} — يلزم الرقم القومي للمشتري واسمه`);
  if ((src.kind === "return_receipt" || src.kind === "credit_note") && blank(src.reference_uuid))
    p.push("المستند الأصلي (البيع) لم يُرفع للمنظومة، فلا يمكن رفع المرتجع");
  return [...new Set(p)];
}

const clean = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => !blank(v))) as T;

/** the receipt (or return receipt) with its uuid, chained to the POS's previous receipt */
export async function buildReceipt(src: EtaSource, previousUUID: string): Promise<{ receipt: Record<string, unknown>; uuid: string; totalAmount: number }> {
  const isReturn = src.kind === "return_receipt";
  const { lines, rate } = etaLineCalcs(src);
  const buyerType = (src.buyer?.type ?? "P").toUpperCase();
  const header: Record<string, unknown> = {
    dateTimeIssued: etaDateTime(src.issued_at),
    receiptNumber: String(src.number ?? src.id).slice(0, 50),
    uuid: "",
    previousUUID: previousUUID ?? "",
  };
  if (isReturn) header.referenceUUID = src.reference_uuid ?? "";
  if (!blank(src.old_uuid)) header.referenceOldUUID = src.old_uuid;
  header.currency = "EGP";
  const a = src.seller.address ?? {};
  const receipt: Record<string, unknown> = {
    header,
    documentType: { receiptType: isReturn ? "r" : "s", typeVersion: "1.2" },
    seller: {
      rin: src.seller.rin ?? "",
      companyTradeName: (src.seller.name ?? "").slice(0, 200),
      branchCode: src.seller.branch_code || "0",
      branchAddress: clean({
        country: "EG", governate: a.governate, regionCity: a.region_city, street: a.street, buildingNumber: a.building_number,
        postalCode: a.postal_code, floor: a.floor, room: a.room, landmark: a.landmark, additionalInformation: a.additional_info,
      }),
      deviceSerialNumber: src.pos?.serial ?? "",
      activityCode: src.seller.activity_code ?? "",
    },
    buyer: clean({
      type: ["B", "P", "F"].includes(buyerType) ? buyerType : "P",
      id: src.buyer?.id, name: src.buyer?.id ? (src.buyer?.name ?? "").slice(0, 100) : undefined,
      mobileNumber: src.buyer?.mobile ? String(src.buyer.mobile).slice(0, 30) : undefined,
    }),
    itemData: lines.map((l) => {
      const item: Record<string, unknown> = {
        internalCode: String(l.src.internal_code).slice(0, 50),
        description: String(l.src.description).replace(/"/g, "'").slice(0, 500),
        itemType: (l.src.item_type ?? "EGS").toUpperCase() === "GS1" ? "GS1" : "EGS",
        itemCode: l.src.item_code ?? "",
        unitType: l.src.unit_type || "EA",
        quantity: Number(l.src.quantity),
        unitPrice: l.unitPrice,
        netSale: l.netSale,
        totalSale: l.totalSale,
        total: l.total,
      };
      if (l.commercial > 0) item.commercialDiscountData = [{ amount: l.commercial, description: "خصم" }];
      if (rate > 0) item.taxableItems = [{ taxType: "T1", amount: l.tax, subType: "V009", rate }];
      return item;
    }),
    totalSales: r5(lines.reduce((s, l) => s + l.totalSale, 0)),
  };
  const totalDisc = r5(lines.reduce((s, l) => s + l.commercial, 0));
  if (totalDisc > 0) receipt.totalCommercialDiscount = totalDisc;
  receipt.netAmount = r5(lines.reduce((s, l) => s + l.netSale, 0));
  const totalAmount = r5(lines.reduce((s, l) => s + l.total, 0));
  if (rate > 0) {
    // the subtype the company chose (V009 general goods by default)
    for (const it of receipt.itemData as Record<string, any>[]) if (it.taxableItems) it.taxableItems[0].subType = src.vat.subtype || "V009";
    receipt.taxTotals = [{ taxType: "T1", amount: r5(lines.reduce((s, l) => s + l.tax, 0)) }];
  }
  receipt.totalAmount = totalAmount;
  receipt.paymentMethod = src.payment_method || "C";
  const uuid = await sha256Hex(etaSerialize(receipt));
  header.uuid = uuid;
  return { receipt, uuid, totalAmount };
}

const PORTAL = { prod: "https://invoicing.eta.gov.eg", preprod: "https://preprod.invoicing.eta.gov.eg" } as const;

/** the QR on the printed receipt: {portal}/receipts/search/{uuid}/share/{dateTimeIssued}#Total:{total},IssuerRIN:{rin} */
export function receiptQr(env: string, uuid: string, issuedAt: string, total: number | string, rin: string): string {
  const portal = PORTAL[(env === "prod" ? "prod" : "preprod") as keyof typeof PORTAL];
  return `${portal}/receipts/search/${uuid}/share/${etaDateTime(issuedAt)}#Total:${Number(total).toFixed(3)},IssuerRIN:${rin}`;
}
