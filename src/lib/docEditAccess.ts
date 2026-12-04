/**
 * 0257 / 0323: who may edit a document, and how. Owner-granted only: «ينتظر موافقتك» = `<key>.update` (the edit goes to
 * the owner as a request), «يعدل مباشرة + إشعار لك» = `<key>.direct` (runs at once, the owner gets a notification).
 */
import type { ChoiceMode } from "./ownerChoice";

export type DocEditEntity = "invoice" | "shipment" | "sale_return" | "purchase_return" | "voucher";

export const DOC_EDIT_KEY: Record<DocEditEntity, string> = {
  invoice: "doc_edit_sales.update",
  shipment: "doc_edit_purchases.update",
  sale_return: "doc_edit_returns.update",
  purchase_return: "doc_edit_returns.update",
  voucher: "doc_edit_vouchers.update",
};

export const DOC_EDIT_DIRECT_KEY: Record<DocEditEntity, string> = Object.fromEntries(
  Object.entries(DOC_EDIT_KEY).map(([e, k]) => [e, k.replace(/\.update$/, ".direct")]),
) as Record<DocEditEntity, string>;

type Can = (key: string, branchId?: string | null) => boolean;

/** off / direct / approval for this person in that branch (`canInBranch` from useAuth; the owner gets «direct») */
export const docEditMode = (canInBranch: Can, entity: DocEditEntity, branchId?: string | null): ChoiceMode =>
  canInBranch(DOC_EDIT_DIRECT_KEY[entity], branchId ?? null) ? "direct" : canInBranch(DOC_EDIT_KEY[entity], branchId ?? null) ? "approval" : "off";

/** the edit button shows for either choice */
export const canEditDoc = (canInBranch: Can, entity: DocEditEntity, branchId?: string | null) =>
  docEditMode(canInBranch, entity, branchId) !== "off";
