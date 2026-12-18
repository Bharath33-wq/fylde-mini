import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, resetDb } from "../src/db";

beforeEach(() => resetDb());

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

describe("API", () => {
  it("lists products", async () => {
    const res = await app.request("/products");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: unknown[] };
    expect(json.data.length).toBe(4);
  });

  it("refuses to place an order without a user", async () => {
    const res = await post("/orders", { lines: [{ productId: 1, quantity: 1 }] });
    expect(res.status).toBe(401);
  });

  it("places an order at the standard price for a first-time customer", async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(201);
    const json = (await res.json()) as { data: { total: string; status: string } };
    expect(json.data.status).toBe("pending");
    expect(json.data.total).toBe("153.99");
  });

  it("rejects an unknown product", async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 999, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(400);
  });

  it("charges the lock price for a pen reordered within 25 days of the LATEST dispatch", async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const pen = async () => {
      const res = await post("/orders", { lines: [{ productId: 1, quantity: 1 }] }, { "x-user-id": "u_alice" });
      return ((await res.json()) as { data: { lines: { unitPrice: string }[]; total: string } }).data;
    };
    const first = await pen();
    db.orders[0]!.status = "dispatched";
    db.orders[0]!.dispatchedAt = new Date(Date.now() - 60 * DAY); // lock long expired
    const second = await pen();
    expect(second.lines[0]!.unitPrice).toBe("149.00");
    db.orders[1]!.status = "dispatched";
    db.orders[1]!.dispatchedAt = new Date(Date.now() - 10 * DAY); // lock active
    const third = await pen();
    expect(first.total).toBe("153.99");
    expect(third.lines[0]!.unitPrice).toBe("109.00");
    expect(third.total).toBe("113.99");
  });

  it.each([-1, 0, 1.5])("rejects a quantity of %s (bug 8)", async (quantity) => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }, { productId: 2, quantity }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(400);
    expect(db.orders).toHaveLength(0);
  });

  it("only lets customers see their own orders (bug 5)", async () => {
    const created = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    const { data } = (await created.json()) as { data: { id: number } };

    const own = await app.request(`/orders/${data.id}`, { headers: { "x-user-id": "u_alice" } });
    expect(own.status).toBe(200);

    const other = await app.request(`/orders/${data.id}`, { headers: { "x-user-id": "u_bob" } });
    expect(other.status).toBe(404);
    expect(await other.text()).not.toContain("u_alice");

    const anon = await app.request(`/orders/${data.id}`);
    expect(anon.status).toBe(401);
  });
});

describe("payment webhook", () => {
  const SECRET = { "x-webhook-secret": "test-secret" };

  const placeOrder = async (userId: string) => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": userId },
    );
    return ((await res.json()) as { data: { id: number } }).data.id;
  };
  const paid = (orderId: number, paymentId = `pay_${orderId}`) =>
    post("/webhooks/payment", { orderId, paymentId, status: "paid" }, SECRET);
  const credit = (userId: string) => db.users.find((u) => u.id === userId)!.credit;

  it("rejects a webhook without the shared secret", async () => {
    const id = await placeOrder("u_bob");
    const res = await post("/webhooks/payment", { orderId: id, paymentId: "p", status: "paid" });
    expect(res.status).toBe(401);
    expect(db.orders[0]!.status).toBe("pending");
  });

  it("marks the order paid and credits the referrer 5.00", async () => {
    const id = await placeOrder("u_bob");
    expect((await paid(id)).status).toBe(200);
    expect(db.orders[0]!.status).toBe("paid");
    expect(credit("u_alice")).toBe("5.00");
  });

  it("is idempotent: a retried webhook credits the referrer only once (bug 6)", async () => {
    const id = await placeOrder("u_bob");
    await paid(id);
    const retry = await paid(id);
    expect(retry.status).toBe(200); // acknowledge, so the provider stops retrying
    await paid(id);
    expect(credit("u_alice")).toBe("5.00");
  });

  it("credits the referrer for the first paid order only, not every order (bug 7)", async () => {
    const first = await placeOrder("u_bob");
    await paid(first);
    const second = await placeOrder("u_bob");
    await paid(second);
    expect(db.orders.map((o) => o.status)).toEqual(["paid", "paid"]);
    expect(credit("u_alice")).toBe("5.00");
  });

  it("does not credit anyone when a customer without a referrer pays", async () => {
    const id = await placeOrder("u_alice");
    await paid(id);
    expect(db.users.map((u) => u.credit)).toEqual(["0.00", "0.00"]);
  });

  it("a late retry does not move a dispatched order back to paid (bug 6)", async () => {
    const id = await placeOrder("u_bob");
    await paid(id);
    const order = db.orders[0]!;
    order.status = "dispatched";
    order.dispatchedAt = new Date();
    await paid(id);
    expect(order.status).toBe("dispatched");
  });
});
