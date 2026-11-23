# Storefront frontend integration

This guide separates the **current API** from a **proposed shipping/checkout
contract**. The shipping endpoints and payloads below are a design for future
implementation, not a working API or a guarantee of final business rules.
The current checkout is disabled.

## Product browsing: available now

Request `GET /store/products?lang=fr&country=FR` or
`GET /store/products/1?lang=fr&country=FR`. Both are public. `lang` takes
precedence over the first `Accept-Language` value. Supported languages are
`en`, `ja`, `es`, `fr`, `de`, `zh-TW`, and `ko`; unsupported or missing
languages fall back to English. A missing product translation falls back to
English; the product's `language` reports the translation actually returned,
or null if neither translation exists.

Pass the shopper's **shipping country**, not a country inferred from language.
Use a two-letter ISO country code; if omitted, the API defaults to `US`.
Refetch products when the language or country changes. A country-specific
price is preferred, then the country's configured currency price, then USD.
There is no currency conversion; show the returned currency even if it is
different from the country's usual currency.

The list still has `{ "products": [...] }` and detail still has
`{ "product": { ... } }`. The existing product fields `id`, `name`,
`description`, `price`, `image_url`, `is_new`, `featured_order`, and
`stock_quantity` remain. `price` remains in major units, and `image_url` is
the first image. The response adds `language`, `currency`, `amount_minor`,
and `images`:

```json
{
  "id": 1,
  "name": "Produit exemple",
  "description": "Description en francais",
  "language": "fr",
  "price": 32,
  "currency": "EUR",
  "amount_minor": 3200,
  "image_url": "https://example.com/front.jpg",
  "images": [
    { "id": 1, "image_url": "https://example.com/front.jpg", "sort_order": 0 },
    { "id": 2, "image_url": "https://example.com/back.jpg", "sort_order": 1 }
  ],
  "is_new": false,
  "featured_order": 1,
  "stock_quantity": 50
}
```

The response is **not identical** to the old one: fields have been added,
values may vary with language and country, and `price`, `currency`, and
`amount_minor` are null when no price is configured. `name` and `language` can
also be null if neither the requested nor English translation is present.
Show an unavailable state for missing data rather than treating null as zero;
an empty `images` array means `image_url` is null. A missing product returns
404. Until the database is migrated and the new product data is entered, old
product text, prices and images are not returned automatically.

Use `amount_minor` with `currency` for monetary calculations and format it
according to the currency's minor-unit exponent (for example 3200 EUR means
EUR 32.00, but 5000 JPY means JPY 5,000). Do not assume two decimal places.
The authenticated `POST /store/quote` accepts a country and cart and returns a
product subtotal only; shipping, tax and total are null, with
`checkout_available: false`. It does not reserve price or stock. See
`API_ENDPOINTS.md` for its current request and response.

**Current payment status:** authenticated `POST /store/payment-intent` and
`POST /store/orders` return 503. Do not start a payment or display a final
shipping fee or total yet.

## Shipping and checkout: proposed, not implemented

The following is a suggested frontend/backend contract so implementation can
start once shipping, taxes, supported countries and carrier rules are agreed.
All endpoints below require authentication. Amounts are integer minor units
in the returned currency. Examples use EUR; rates and delivery times are
illustrative, not promises.

### 1. Send address and get shipping choices

When the shopper has entered the cart and delivery address, request shipping
options. No frontend-calculated price or fee is sent. The address and cart
are used for both regional pricing and shipping.

`POST /store/shipping-quotes`

```json
{
  "items": [{ "product_id": 1, "quantity": 2 }],
  "shipping_address": {
    "name": "Example Customer",
    "address_line1": "1 Example Street",
    "address_line2": null,
    "city": "Paris",
    "region": null,
    "postal_code": "75001",
    "country": "FR"
  }
}
```

Proposed response:

```json
{
  "shipping_quote_id": "sq_example",
  "expires_at": "2027-01-01T12:15:00Z",
  "currency": "EUR",
  "subtotal_minor": 6400,
  "shipping_options": [
    {
      "id": "standard",
      "label": "Standard",
      "shipping_minor": 500,
      "estimated_delivery_min_days": 3,
      "estimated_delivery_max_days": 5
    }
  ]
}
```

Display each returned shipping fee after this response, in its returned
currency, and let the shopper select an option. No fee should be displayed as
final before a successful response. If no option is available, show that
delivery is unavailable and prevent checkout. Address validation errors
should identify fields to correct; carrier/service failures should be
distinguished from an unsupported address and allow retry. If product prices
resolve to mixed currencies, the backend must reject the quote rather than
silently convert them.

If the cart, quantity, or any address field changes, discard the shipping
quote and selected option, then request new options. Do the same if the quote
expires. Language changes alone need not invalidate prices, but refresh any
labels if the eventual implementation localizes them.

### 2. Select an option and show the final total

`POST /store/shipping-quotes/{shipping_quote_id}/select`

```json
{ "shipping_option_id": "standard" }
```

Proposed response:

```json
{
  "checkout_quote_id": "cq_example",
  "expires_at": "2027-01-01T12:10:00Z",
  "currency": "EUR",
  "subtotal_minor": 6400,
  "shipping_minor": 500,
  "tax_minor": 690,
  "total_minor": 7590
}
```

Only after this response should the UI show the full payable total, including
the shipping and applicable tax returned by the server. Tax treatment and the
shipping provider are still to be decided; the example is illustrative.
Requote when the address, cart or selection changes, or the quote expires.
The backend must reject expired or changed quotes rather than charge a
different amount without the shopper's review.

### 3. Pay using the server-side quote

`POST /store/payment-intent`

```json
{ "checkout_quote_id": "cq_example" }
```

Proposed response:

```json
{
  "clientSecret": "pi_example_secret_example",
  "intentId": "pi_example",
  "currency": "EUR",
  "amount_minor": 7590
}
```

**Do not send the shipping fee, tax, total or currency back as the payment
amount.** The server must retrieve the quote belonging to the authenticated
shopper, revalidate its expiry, address, cart, stock and pricing, and create
the payment for the server-calculated total. If the total or availability
changes, it should reject the request and require a fresh quote and explicit
shopper review. The frontend confirms the payment with Stripe using
`clientSecret`, never a secret API key.

Use an `Idempotency-Key` request header for payment creation and reuse the
same key when retrying the same attempt, so a network retry does not create
another charge. A new reviewed checkout attempt uses a new key. Exact
idempotency and error codes are part of the future implementation.

### 4. Create or retrieve the order

After Stripe reports success, the proposed `POST /store/orders` request is:

```json
{
  "checkout_quote_id": "cq_example",
  "payment_intent_id": "pi_example",
  "customer": { "name": "Example Customer", "email": "customer@example.com" }
}
```

Proposed success response: `{ "status": "success", "order_id": "ABCDEFGH" }`.
The server must use the quote's stored address, selected shipping option,
cart and amounts; it must verify the payment status, owner, currency and
amount and prevent the same payment from creating multiple orders. Retrying
the same order request must return the existing order, not create another.
Payment confirmation may be asynchronous: the backend should reconcile
payments through verified Stripe webhooks as well as frontend requests.
The exact pending/retry response and order-status lookup remain to be designed;
do not treat a client-side Stripe success alone as an order confirmation.

For both shipping and checkout, the future backend should define stable error
codes for invalid/unsupported addresses, unavailable shipping, expired or
changed quotes, unavailable stock, payment failures and temporary provider
errors. The frontend should show an actionable message, and should not
silently substitute a fee, currency, shipping method or address.
