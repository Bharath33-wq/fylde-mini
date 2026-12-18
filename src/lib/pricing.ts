import type { Money, Order, OrderLine, Product } from "../types";

/** A single pen keeps the lower price if it's reordered within this many days. */
export const PRICE_LOCK_DAYS = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When the customer's most recent single-pen order was dispatched, or null if
 * they have never had one dispatched.
 */
export function lastSinglePenDispatch(
  orders: Order[],
  products: Product[],
): Date | null {
  const singlePenIds = new Set(
    products.filter((p) => p.singlePen).map((p) => p.id),
  );
  // Orders are not guaranteed to be in any order, and `find` returns the
  // FIRST match (usually the oldest), so pick the latest dispatch explicitly.
  let latest: Date | null = null;
  for (const o of orders) {
    if (o.dispatchedAt === null) continue;
    if (!o.lines.some((l) => singlePenIds.has(l.productId))) continue;
    if (latest === null || o.dispatchedAt > latest) latest = o.dispatchedAt;
  }
  return latest;
}

/**
 * Price-lock rule: the lock lasts exactly 25 days (25 x 24 hours) from the
 * moment the last single pen was dispatched. Ordering at any point before
 * that moment gets the lock price; at or after it, the standard price.
 */
export function isPriceLockActive(
  lastDispatch: Date | null,
  now: Date,
): boolean {
  if (!lastDispatch) return false;
  // Compare exact milliseconds. Rounding to whole days (Math.floor + <=)
  // kept the lock on until 25 days 23:59:59 after dispatch.
  const elapsedMs = now.getTime() - lastDispatch.getTime();
  return elapsedMs < PRICE_LOCK_DAYS * DAY_MS;
}

/** The price a customer pays for one unit of `product` right now. */
export function unitPriceFor(product: Product, lockActive: boolean): Money {
  if (product.singlePen && lockActive && product.lockPrice) {
    return product.lockPrice;
  }
  return product.standardPrice;
}

export type Totals = {
  subtotal: Money;
  vat: Money;
  delivery: Money;
  total: Money;
};

/**
 * Order totals. All prices INCLUDE VAT (UK retail), so `vat` is the VAT
 * contained in the subtotal, for the invoice - it is not added on top.
 * total = subtotal + delivery. Every value is a string with 2 decimals.
 */
export function computeTotals(
  lines: OrderLine[],
  products: Product[],
  delivery: Money,
): Totals {
  // Work in integer pence so we never add floats (0.1 + 0.2 !== 0.3) and never
  // add a Money string to a number (which concatenates instead of adding).
  let subtotalPence = 0;
  let vatPence = 0;
  for (const line of lines) {
    const product = products.find((p) => p.id === line.productId);
    if (!product) throw new Error(`Unknown product ${line.productId}`);
    const linePence = toPence(line.unitPrice) * line.quantity;
    subtotalPence += linePence;
    // Prices INCLUDE VAT, so the VAT inside a gross price is
    // gross * rate / (100 + rate), e.g. 12.00 at 20% contains 2.00 of VAT.
    // (gross * rate / 100 would be VAT added on top: 2.40.)
    vatPence += Math.round((linePence * product.vatRate) / (100 + product.vatRate));
  }
  const deliveryPence = toPence(delivery);
  return {
    subtotal: fromPence(subtotalPence),
    vat: fromPence(vatPence),
    delivery: fromPence(deliveryPence),
    total: fromPence(subtotalPence + deliveryPence),
  };
}

/** "109.00" -> 10900. Money strings always have at most 2 decimals. */
export function toPence(amount: Money): number {
  return Math.round(Number(amount) * 100);
}

/** 10900 -> "109.00" */
export function fromPence(pence: number): Money {
  return (pence / 100).toFixed(2);
}
