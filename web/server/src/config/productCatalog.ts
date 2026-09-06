import type { CommerceProductCode } from "../../../../shared/api-types.js";

// Locked Phase 13D prices: integer Rupiah. Founder is a price, never a license type.
export const PUBLIC_PRO_DEVICE_LIMIT = 2;
export const OFFICIAL_PURCHASE_URLS: Record<CommerceProductCode, string> = {
  PRO_MONTHLY: "https://tokotelegram.com/toko/account-manager-d790ac55/p/cmtl93ehs002pd57xlvdy8rqp",
  PRO_YEARLY: "https://tokotelegram.com/toko/account-manager-d790ac55/p/cmtl9uj2l0034d57x0tvkv8ab",
  PRO_LIFETIME: "https://tokotelegram.com/toko/account-manager-d790ac55/p/cmtl94svv002rd57x936oc84j",
};
export const PRODUCT_CATALOG = [
  { product_code: "PRO_MONTHLY", name: "PRO Monthly", plan: "PRO", license_type: "SUBSCRIPTION", billing_cycle: "MONTHLY", standard_price: 30000, founder_price: 19900, activation_limit: PUBLIC_PRO_DEVICE_LIMIT, status: "ACTIVE", display_order: 1 },
  { product_code: "PRO_YEARLY", name: "PRO Yearly", plan: "PRO", license_type: "SUBSCRIPTION", billing_cycle: "YEARLY", standard_price: 100000, founder_price: 89900, activation_limit: PUBLIC_PRO_DEVICE_LIMIT, status: "ACTIVE", display_order: 2 },
  { product_code: "PRO_LIFETIME", name: "PRO Lifetime", plan: "PRO", license_type: "LIFETIME", billing_cycle: null, standard_price: 349900, founder_price: 229900, activation_limit: PUBLIC_PRO_DEVICE_LIMIT, status: "ACTIVE", display_order: 3 },
] as const;

export function findProduct(code: unknown) {
  return PRODUCT_CATALOG.find(product => product.product_code === code);
}

export function safePurchaseUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim() || value.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(value.trim())) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}

export function purchaseUrl(code: CommerceProductCode): string | null {
  // A configured but invalid product URL fails closed, not to an unrelated listing.
  return safePurchaseUrl(
    process.env[`COMMERCE_${code}_PURCHASE_URL`]
      ?? process.env.COMMERCE_STOREFRONT_URL
      ?? OFFICIAL_PURCHASE_URLS[code],
  );
}
