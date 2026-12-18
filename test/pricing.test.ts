import { describe, expect, it } from "vitest";
import { db, resetDb } from "../src/db";
import { computeTotals, isPriceLockActive } from "../src/lib/pricing";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2027-01-20T10:00:00Z");

describe("isPriceLockActive", () => {
  it("is off when there was no previous single pen", () => {
    expect(isPriceLockActive(null, now)).toBe(false);
  });
  it("is on 24 days after dispatch", () => {
    expect(isPriceLockActive(new Date(now.getTime() - 24 * DAY), now)).toBe(true);
  });
  it("is off 25 days and 1 hour after dispatch", () => {
    const dispatched = new Date(now.getTime() - 25 * DAY - 60 * 60 * 1000);
    expect(isPriceLockActive(dispatched, now)).toBe(false);
  });
  it("is on 1 ms before 25 days, and off at exactly 25 days (bug 3)", () => {
    const at = (ms: number) => new Date(now.getTime() - ms);
    expect(isPriceLockActive(at(25 * DAY - 1), now)).toBe(true);
    expect(isPriceLockActive(at(25 * DAY), now)).toBe(false);
    expect(isPriceLockActive(at(25 * DAY + 12 * 60 * 60 * 1000), now)).toBe(false);
  });
});

describe("computeTotals", () => {
  resetDb();

  it("adds delivery to a zero-VAT order", () => {
    const t = computeTotals(
      [{ productId: 1, quantity: 1, unitPrice: "109.00" }],
      db.products,
      "4.99",
    );
    expect(t).toEqual({
      subtotal: "109.00",
      vat: "0.00",
      delivery: "4.99",
      total: "113.99",
    });
  });

  it("adds money as numbers, not strings, and keeps 2 decimals (bug 1)", () => {
    // 3 x 0.10 is 0.30000000000000004 in floating point.
    const t = computeTotals(
      [{ productId: 1, quantity: 3, unitPrice: "0.10" }],
      db.products,
      "4.99",
    );
    expect(t.subtotal).toBe("0.30");
    expect(t.total).toBe("5.29");
  });

  it("works out the VAT included in a 20% item", () => {
    const t = computeTotals(
      [{ productId: 3, quantity: 1, unitPrice: "12.00" }],
      db.products,
      "4.99",
    );
    expect(t.vat).toBe("2.00");
    expect(t.total).toBe("16.99");
  });

  it("only counts VAT on the 20% lines of a mixed order (bug 2)", () => {
    const t = computeTotals(
      [
        { productId: 1, quantity: 1, unitPrice: "149.00" }, // 0% medicine
        { productId: 3, quantity: 2, unitPrice: "12.00" }, // 20% supplement
        { productId: 4, quantity: 1, unitPrice: "3.50" }, // 20% accessory
      ],
      db.products,
      "4.99",
    );
    // VAT inside 24.00 is 4.00; VAT inside 3.50 is 0.5833 -> 0.58
    expect(t.vat).toBe("4.58");
    expect(t.subtotal).toBe("176.50");
    expect(t.total).toBe("181.49");
  });
});
