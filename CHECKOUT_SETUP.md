# Checkout setup

## Database (MariaDB)
Run in order against the `smartdevice` database:
1. `SHOPPING_SYSTEM_MIGRATION_MARIADB.sql` – shipping/checkout quote tables (column types read from `users.id`/`products.id`; includes EasyPost columns).
2. `ORDERS_MIGRATION_MARIADB.sql` – `orders` table (one row per product; rows of an order share `order_id`; `payment` = Stripe payment intent id; unique on `(payment, product_id)` for idempotency).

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
