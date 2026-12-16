# Checkout setup

## Database (MariaDB)
Run in order against the `smartdevice` database:
1. `SHOPPING_SYSTEM_MIGRATION_MARIADB.sql` – shipping/checkout quote tables (column types read from `users.id`/`products.id`; includes EasyPost columns).
2. `ORDERS_MIGRATION_MARIADB.sql` – `orders` table (one row per product; rows of an order share `order_id`; `payment` = Stripe payment intent id; unique on `(payment, product_id)` for idempotency).

3. `STOCK_MIGRATION_MARIADB.sql` – makes `products.stock_quantity` `INT NOT NULL DEFAULT 0` with a non-negative CHECK (NULLs become 0). **It cannot know your real counts**: after running it, set them, e.g. `UPDATE products SET stock_quantity = 1000 WHERE id IN (1, 2);` (snippet and a sold-quantity cross-check query are in the file). A product with stock < 1 is reported `in_stock: false` and cannot be quoted or paid for. Alternatively use `PUT /store/admin/stock/:product_id` (needs `ADMIN_USER_IDS`).

`SHOPPING_SYSTEM_MIGRATION.sql` and `EASYPOST_INTEGRATION.sql` are deprecated.

## Cloud Run environment variables
| Variable | Purpose |
|---|---|
| `NODE_ENV=production` | Disables mock shipping rates / test warehouse |
| `EASYPOST_API_KEY` | Live shipping rates (missing → `shipping_unavailable` error in production) |
| `WAREHOUSE_{US,JP,CN}_{NAME,ADDRESS_LINE1,CITY,REGION,POSTAL_CODE,COUNTRY}` | Ship-from addresses |
| `STRIPE_SECRET_KEY` | Payments |
| `STRIPE_WEBHOOK_SECRET` | Verifies `POST /store/stripe-webhook` |
| `SENDGRID_API_KEY`, `EMAIL_FROM` | Order confirmation email (optional, best effort) |

## Stripe webhook
Point a Stripe endpoint at `https://<api-host>/store/stripe-webhook` with events `payment_intent.succeeded` and `payment_intent.payment_failed`. Orders are created idempotently by either the webhook or `POST /store/orders` (whichever arrives first); a failed payment cancels pending orders and restores stock.


## Order lookup
- `GET /store/orders` – the signed-in user's orders (grouped by `order_id`, newest first).
- `GET /store/orders/:order_id` – one order (404 unless it belongs to the caller). Use for the success page. `POST /store/orders` now requires a `succeeded` PaymentIntent; if the browser call is rejected, the webhook still creates the order, so poll this endpoint.
- Orders store `carrier_code`, `easypost_rate_id`, `easypost_shipment_id` (re-run `ORDERS_MIGRATION_MARIADB.sql`, which also adds `shipping_options.easypost_shipment_id`) plus empty `tracking_code`/`tracking_url`/`label_url` for fulfilment. Label purchase is not automated yet.

## Stripe test-mode go-live checklist
1. Run both migrations (above), then deploy this API with `STRIPE_SECRET_KEY=sk_test_...`, `STRIPE_WEBHOOK_SECRET`, `EASYPOST_API_KEY` (test key), `WAREHOUSE_*`, optionally `SENDGRID_API_KEY`/`EMAIL_FROM`. Use the test publishable key (`pk_test_...`) in the frontend.
2. Stripe Dashboard (test mode) → Developers → Webhooks → add `https://<api-host>/store/stripe-webhook`, events `payment_intent.succeeded` and `payment_intent.payment_failed`; copy the signing secret into `STRIPE_WEBHOOK_SECRET` and redeploy. Locally: `stripe listen --forward-to localhost:<port>/store/stripe-webhook`.
3. Buy with card `4242 4242 4242 4242`, any future expiry, any CVC/ZIP. Declines: `4000 0000 0000 0002`.
4. Verify:
   - A row exists in `orders` (status `pending`, `payment` = `pi_...`, EasyPost ids set) and `products.stock_quantity` dropped by the quantity.
   - `GET /store/orders/<order_id>` returns the order; the confirmation email arrives (if configured).
   - Stripe webhook delivery shows 200. Log lines to look for: no `[STRIPE_WEBHOOK] Signature verification failed`, no `needs manual review`, no `[ORDERS] Confirmation email failed`.
   - Re-sending the event in Stripe creates no second order (idempotent).
   - Declined card: orders cancelled and stock restored.
