import { Hono } from "hono";
import { z } from "zod";
import { DELIVERY_FEE, db } from "./db";
import {
  computeTotals,
  fromPence,
  isPriceLockActive,
  lastSinglePenDispatch,
  toPence,
  unitPriceFor,
} from "./lib/pricing";
import type { Order, OrderLine } from "./types";

type Env = { Variables: { userId: string } };

export const app = new Hono<Env>();

/** Referrer reward: GBP 5 credit when the friend's FIRST order is paid. */
const REFERRAL_REWARD_PENCE = 500;
/** Shared secret the payment provider sends with every webhook (mock). */
export const WEBHOOK_SECRET = "test-secret";

// Auth (mock): the logged-in user's id arrives in the x-user-id header
app.use("/orders/*", async (c, next) => {
  const userId = c.req.header("x-user-id");
  if (!userId || !db.users.some((u) => u.id === userId)) {
    return c.json({ error: "Unauthorised" }, 401);
  }
  c.set("userId", userId);
  await next();
});
app.use("/orders", async (c, next) => {
  const userId = c.req.header("x-user-id");
  if (!userId || !db.users.some((u) => u.id === userId)) {
    return c.json({ error: "Unauthorised" }, 401);
  }
  c.set("userId", userId);
  await next();
});

// Products
app.get("/products", (c) => c.json({ data: db.products }));

// Place an order
const createOrderSchema = z.object({
  lines: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        // Whole, positive quantities only. A negative quantity made a negative
        // line total, which lowered the order total (free/discounted pens).
        quantity: z.number().int().positive(),
      }),
    )
    .min(1),
});

app.post("/orders", async (c) => {
  const userId = c.get("userId");
  const parsed = createOrderSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Invalid body" }, 400);

  const history = db.orders.filter((o) => o.userId === userId);
  const lockActive = isPriceLockActive(
    lastSinglePenDispatch(history, db.products),
    new Date(),
  );

  const lines: OrderLine[] = [];
  for (const l of parsed.data.lines) {
    const product = db.products.find((p) => p.id === l.productId);
    if (!product) return c.json({ error: `Unknown product ${l.productId}` }, 400);
    lines.push({
      productId: product.id,
      quantity: l.quantity,
      unitPrice: unitPriceFor(product, lockActive),
    });
  }

  const totals = computeTotals(lines, db.products, DELIVERY_FEE);
  const order: Order = {
    id: db.nextOrderId++,
    userId,
    status: "pending",
    lines,
    ...totals,
    createdAt: new Date(),
    dispatchedAt: null,
    paymentId: null,
  };
  db.orders.push(order);
  return c.json({ data: order }, 201);
});

// View one order
app.get("/orders/:id", (c) => {
  const userId = c.get("userId");
  const id = Number(c.req.param("id"));
  // Scope the lookup to the logged-in user. Someone else's order gets the
  // same 404 as a missing one, so ids can't be probed to see which exist.
  const order = db.orders.find((o) => o.id === id && o.userId === userId);
  if (!order) return c.json({ error: "Not found" }, 404);
  return c.json({ data: order });
});

// Payment provider webhook
// Providers retry webhooks (timeouts, network errors), so the same event can
// arrive more than once.
const webhookSchema = z.object({
  orderId: z.number(),
  paymentId: z.string().min(1),
  status: z.enum(["paid", "failed"]),
});

app.post("/webhooks/payment", async (c) => {
  if (c.req.header("x-webhook-secret") !== WEBHOOK_SECRET) {
    return c.json({ error: "Unauthorised" }, 401);
  }
  const parsed = webhookSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Invalid body" }, 400);

  const order = db.orders.find((o) => o.id === parsed.data.orderId);
  if (!order) return c.json({ error: "Not found" }, 404);

  if (parsed.data.status === "paid") {
    // Idempotency: only a pending order can become paid. A retried webhook for
    // an order we already handled (paid, dispatched, cancelled) is acknowledged
    // with 200 so the provider stops retrying, but changes nothing: no second
    // referral credit and no moving a dispatched order back to "paid".
    // In production this would be a conditional UPDATE ... WHERE status =
    // 'pending' inside a transaction, plus a unique index on the provider's
    // event id, so two concurrent deliveries can't both win.
    if (order.status !== "pending") {
      return c.json({ ok: true, duplicate: true });
    }
    order.status = "paid";
    order.paymentId = parsed.data.paymentId;

    // Referral reward: only for the referred customer's FIRST paid order, and
    // only once ever. The flag lives on the referred customer (in Postgres:
    // a column set in the same transaction as the credit) so it still holds
    // if an earlier order is later cancelled or refunded.
    const customer = db.users.find((u) => u.id === order.userId);
    if (customer?.referredBy && !customer.referralRewarded) {
      const referrer = db.users.find((u) => u.id === customer.referredBy);
      if (referrer) {
        referrer.credit = fromPence(toPence(referrer.credit) + REFERRAL_REWARD_PENCE);
        customer.referralRewarded = true;
      }
    }
  }
  return c.json({ ok: true });
});
