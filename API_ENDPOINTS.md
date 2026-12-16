# Unicorn API Endpoints Reference

## Authentication

### POST /auth/signup
Create account with email/password
```
Body: {
  "email": "user@example.com",
  "password": "password123"
}
Response: {
  "message": "Account created...",
  "user_id": 123,
  "email": "user@example.com"
}
```

### POST /auth/login
Login with an email or username and password. Existing clients may continue to
send `email` instead of `identifier`. If both are supplied, they must match
after trimming and case normalization; either field may contain a username.
```
Body: {
  "identifier": "user@example.com",
  "password": "password123"
}
Response: {
  "message": "Login successful",
  "token": "eyJhbGc...",
  "user_id": 123,
  "email": "user@example.com"
}
```

Unknown identifiers and incorrect passwords return the same `401` response.
Unverified email addresses and accounts without password login enabled remain
ineligible to log in. Failed or pending attempts are limited to 10 per
normalized identifier and 100 per source IP per 15 minutes per server process
(`429`); successful credential checks do not consume the limit. Taucho users
share the source-IP limit. The limit is not shared across instances or restarts,
so a shared rate limiter or gateway protection is recommended for
multi-instance deployments. The configured trusted proxy must supply the
correct client IP.

Usernames are optional and are not currently assigned by signup or SSO. An
administrator must provision a unique username before username login can work.
Use case-insensitive, trimmed names without `@`, so they cannot be confused
with email addresses. Existing accounts can continue to use their email.
SSO-created accounts without password login currently need to authenticate
through SSO and call `/auth/password`; there is no unauthenticated password
recovery endpoint yet.

### POST /auth/verify-email/resend
Resend email verification link
```
Body: {
  "email": "user@example.com"
}
Response: {
  "message": "If this account needs confirmation, a new email has been sent."
}
```

### GET /auth/verify-email
Verify email with token (click from email)
```
Query: ?token=<verification_token>
Response: HTML success/failure page
```

### GET /auth/user/check
Check if user exists by email (public)
```
Query: ?email=user@example.com
Response: {
  "exists": true,
  "email": "user@example.com",
  "user_id": 123
}
or
{
  "exists": false,
  "email": "user@example.com"
}
```

### POST /auth/user/register ⭐ SSO
Register new user from Taucho assertion
```
Body: {
  "assertion": "<jwt_signed_by_taucho>"
}
Response (201): {
  "message": "Account registered successfully",
  "token": "eyJhbGc...",
  "user_id": 456,
  "email": "user@example.com"
}
```

### POST /auth/taucho/exchange ⭐ SSO
Link existing user to Taucho account
```
Body: {
  "assertion": "<jwt_signed_by_taucho>"
}
Response: {
  "message": "Taucho account linked successfully",
  "token": "eyJhbGc...",
  "user_id": 123,
  "email": "user@example.com"
}
```

### POST /auth/password
Set/change password (auth required)
```
Headers: Authorization: Bearer <token>
Body: {
  "password": "newpassword123"
}
Response: {
  "message": "Password set successfully"
}
```

### POST /auth/verify
Verify token is valid (auth required)
```
Headers: Authorization: Bearer <token>
Response: {
  "message": "Token is valid",
  "user_id": 123,
  "email": "user@example.com"
}
```

---

## Devices

### POST /devices/register
Register device (called by firmware on boot)
```
Body: {
  "device_id": "device-abc123",
  "name": "My Light",
  "device_type": "penlightwaver" | "crackerpopper"
}
Response: {
  "registered": true,
  "already_existed": false,
  "device_id": "device-abc123",
  "claim_code": "ABC123"
}
```

### POST /devices/claim
Claim device with code (auth required)
```
Headers: Authorization: Bearer <token>
Body: {
  "claim_code": "ABC-123"
}
Response: {
  "success": true,
  "device_id": "device-abc123",
  "user_id": 123
}
```

### GET /devices/mine
List user's devices (auth required)
```
Headers: Authorization: Bearer <token>
Response: {
  "devices": [
    {
      "id": "device-abc123",
      "name": "My Light",
      "type": "penlightwaver",
      "online": true,
      "lastSeen": "2024-10-01T10:30:00Z",
      "light": "on",
      "motor": "stopped",
      "rgb": "#FF0000"
    }
  ]
}
```

### GET /devices/:deviceId/status
Get device status (auth required). `online` is `true`, `false`, or `null` (unknown: nothing received from the device since API start; `last_seen` is then `null` too). See EXTERNAL_API.md; window set by `DEVICE_ONLINE_TIMEOUT_SECONDS` (default 120).
```
Headers: Authorization: Bearer <token>
Response: {
  "status": {
    "online": true,
    "lastSeen": "2024-10-01T10:30:00Z",
    "light": "on",
    "motor": "stopped",
    "rgb": "#FF0000"
  }
}
```

### POST /devices/:deviceId/light
Turn light on or off (auth required). `state` must be `"on"` or `"off"`, otherwise `400`.
```
Headers: Authorization: Bearer <token>
Body: { "state": "on" }
Response: {
  "status": "ok",
  "device_id": "...",
  "light": "on"
}
```

### POST /devices/:deviceId/motor
Run or stop the motor (auth required). `state` must be `"run"` or `"stop"`, otherwise `400`.
```
Headers: Authorization: Bearer <token>
Body: { "state": "run" }
Response: {
  "status": "ok",
  "device_id": "...",
  "motor": "running"
}
```

### Deprecated aliases
These still work and share the handlers above, but new clients should not use them:
`POST /devices/:deviceId/light/on`, `/light/off`, `/motor/run`, `/motor/stop`, `/wave/stop`
(`/wave/stop` is equivalent to `POST /wave` with `{"speed": 0}`).

### POST /devices/:deviceId/rgb
Set RGB color (auth required)
```
Headers: Authorization: Bearer <token>
Body: {
  "color": "#FF0000"
}
Response: {
  "success": true,
  "color": "#FF0000"
}
```

### POST /devices/:deviceId/wave
Start or stop the wave animation (auth required)
```
Headers: Authorization: Bearer <token>
Body: {
  "speed": 100,
  "color": "white",
  "brightness": 200,
  "durationSeconds": 0
}
Response: {
  "status": "ok",
  "speed": 100
}
```
`speed` is an integer 0-100 (default 100); `0` stops the wave (response: `{"status":"ok","speed":0,"motor":"stopped","rgb":"off"}`),
other values or non-integers return `400`. `color`, `brightness` and `durationSeconds` are optional and ignored when `speed` is 0.
The old `motorSpeed` field is still accepted as an alias for `speed` (deprecated).
The motor cannot turn the mechanism at low power, so for speed 1-100 the API sends the device a value scaled onto 81-100
(1 -> 81, 50 -> 90, 100 -> 100). Responses always use the 1-100 scale.

### GET /devices/:deviceId/light/status
Get light status (auth required)
```
Headers: Authorization: Bearer <token>
Response: {
  "light": "on"
}
```

### GET /devices/:deviceId/motor/status
Get motor status (auth required)
```
Headers: Authorization: Bearer <token>
Response: {
  "motor": "stopped"
}
```

### GET /devices/:deviceId/rgb/status
Get RGB status (auth required)
```
Headers: Authorization: Bearer <token>
Response: {
  "rgb": "#FF0000"
}
```

### PATCH /devices/:deviceId/name
Rename device (auth required)
```
Headers: Authorization: Bearer <token>
Body: {
  "name": "New Name"
}
Response: {
  "success": true,
  "device_id": "device-abc123",
  "name": "New Name"
}
```

---

## Store

### GET /store/products

List products (public). Use `?lang=fr` or the first `Accept-Language` value;
unsupported languages and missing translations fall back to English. Supported
languages are `en`, `ja`, `es`, `fr`, `de`, `zh-TW`, and `ko`. Each product's
`language` is the translation actually returned, or null if none exists.

Use `?country=FR` to select the country price; the default is US. Selection is
country-specific price, then the country's configured currency price, then USD.
No exchange-rate conversion occurs. If no price exists, `price`, `currency`,
and `amount_minor` are null. `price` is in major units for existing clients;
`amount_minor` and `currency` provide precise amounts. `image_url` is the first
image, and `images` contains all images in display order.

Example: `GET /store/products?lang=fr&country=FR`
```json
{
  "products": [{
    "id": 1, "name": "Produit exemple", "description": "Description en francais",
    "language": "fr", "price": 32, "currency": "EUR", "amount_minor": 3200,
    "image_url": "https://example.com/front.jpg",
    "images": [
      { "id": 1, "image_url": "https://example.com/front.jpg", "sort_order": 0 },
      { "id": 2, "image_url": "https://example.com/back.jpg", "sort_order": 1 }
    ],
    "is_new": false, "featured_order": 1,
    "stock_quantity": 50, "stock": 50, "in_stock": true, "available": true
  }]
}
```

**Stock fields (use these to enable/disable purchase buttons):**
`in_stock` / `available` (identical booleans; `false` when on-hand quantity < 1,
NULL or negative counts as 0) and `stock_quantity` / `stock` (identical
non-negative integers, the on-hand count; cap the quantity selector at it).
Stock decreases only when a payment succeeds and an order is created (once per
payment), and is restored if the payment fails.

### GET /store/products/:product_id

Get one product (public), with the same `lang` and `country` selection and
product fields as the list. Returns 404 if the product does not exist.

### POST /store/quote

Calculate a product subtotal (auth required). This is not a final price or a
reservation. Send the intended shipping country and get a new quote when the
country or cart changes.
```json
{ "country": "FR", "items": [{ "product_id": 1, "quantity": 2 }] }
```
```json
{
  "country": "FR", "currency": "EUR",
  "items": [{ "product_id": 1, "quantity": 2, "unit_amount_minor": 3200, "amount_minor": 6400 }],
  "subtotal_minor": 6400, "shipping_minor": null, "tax_minor": null,
  "total_minor": null, "checkout_available": false
}
```
Missing prices, insufficient stock, duplicate products, and mixed currencies
are rejected. Insufficient/zero stock returns 400
`{ "error", "code": "stock_unavailable", "product_id", "available" }`.
Prices and stock can change after the quote.

### POST /store/shipping-quotes

Get shipping options for a destination address (auth required). Returns available
shipping methods and costs based on the cart and destination country.

**Request:**
```json
{
  "items": [
    { "product_id": 1, "quantity": 2 }
  ],
  "shipping_address": {
    "name": "John Doe",
    "address_line1": "123 Main Street",
    "address_line2": null,
    "city": "Paris",
    "region": null,
    "postal_code": "75001",
    "country": "FR"
  }
}
```

**Response (200):**
```json
{
  "shipping_quote_id": "sq_a1b2c3d4",
  "expires_at": "2027-01-02T00:15:00.000Z",
  "currency": "EUR",
  "subtotal_minor": 6400,
  "shipping_options": [
    {
      "id": "so_e5f6g7h8",
      "label": "Standard Shipping",
      "shipping_minor": 500,
      "estimated_delivery_min_days": 3,
      "estimated_delivery_max_days": 5
    },
    {
      "id": "so_i9j0k1l2",
      "label": "Express Shipping",
      "shipping_minor": 1200,
      "estimated_delivery_min_days": 1,
      "estimated_delivery_max_days": 2
    }
  ]
}
```

The quote expires in 15 minutes. Address must include all required fields:
name, address_line1, city, postal_code, country. The API validates address
fields and returns detailed field-level errors if validation fails.

**Error responses:**
- 400: Invalid address fields (includes `fields` with errors)
- 400: Insufficient stock (code: `stock_unavailable`)
- 400: Product pricing error (code: `product_pricing_error`)
- 400: Mixed currencies (code: `mixed_currencies`)
- 401: Authentication required

### POST /store/shipping-quotes/:shipping_quote_id/select

Select a shipping option to proceed to checkout (auth required). Calculates
final total including tax based on the destination country.

**Request:**
```json
{ "shipping_option_id": "so_e5f6g7h8" }
```

**Response (200):**
```json
{
  "checkout_quote_id": "cq_m3n4o5p6",
  "expires_at": "2027-01-02T00:10:00.000Z",
  "currency": "EUR",
  "subtotal_minor": 6400,
  "shipping_minor": 500,
  "tax_minor": 1380,
  "total_minor": 8280
}
```

The quote expires in 10 minutes. This is the final amount the customer will pay.
Only use this quote ID and amount for payment. If the cart, address, or
shipping method changes, discard this quote and request a new one.

**Error responses:**
- 400: Quote expired (code: `quote_expired`)
- 400: Shipping option does not belong to this quote
- 403: Not authorized (quote belongs to different user)
- 404: Quote not found
- 500: Database error

### POST /store/payment-intent

Create a Stripe payment intent for a checkout quote (auth required). The
server verifies the quote and creates a payment for the calculated total.

**Request:**
```json
{ "checkout_quote_id": "cq_m3n4o5p6" }
```

**Headers:**
- `Authorization: Bearer <token>` (required)
- `Idempotency-Key: <key>` (optional, recommended for idempotency)

**Response (200):**
```json
{
  "clientSecret": "pi_example_secret_12345...",
  "intentId": "pi_example",
  "currency": "eur",
  "amount_minor": 8280
}
```

Pass the `clientSecret` to Stripe's frontend SDK to confirm the payment.
The amount and currency are verified against the checkout quote server-side.

**Error responses:**
- 400: Quote expired (code: `quote_expired`)
- 409: Stock no longer available (code: `stock_unavailable`, with `product_id` and `available`); stock is re-checked before payment, and is decremented atomically when the order is created
- 503: Stripe not configured

### POST /store/orders

Create an order after payment is confirmed (auth required). Verifies payment
status with Stripe and creates order records.

**Request:**
```json
{
  "checkout_quote_id": "cq_m3n4o5p6",
  "payment_intent_id": "pi_example",
  "customer": {
    "name": "John Doe",
    "email": "john@example.com"
  }
}
```

**Response (201):**
```json
{
  "status": "success",
  "order_id": "ABCDEF12"
}
```

The order ID can be used to track the order. Stock is decremented immediately.
If the same payment intent is submitted again, the existing order is returned
(idempotent).

**Server-side verification:**
- Quote ownership and expiration
- Payment intent succeeds with Stripe
- Payment amount matches quote total
- Payment currency matches quote currency
- Stock availability for all items

**Error responses:**
- 400: Quote expired (code: `quote_expired`)
- 400: Insufficient stock (code: `stock_unavailable`)
- 400: Invalid payment intent (code: `invalid_payment_intent`)
- 400: Payment not completed (code: `payment_not_succeeded`)
- 400: Amount mismatch (code: `amount_mismatch`)
- 400: Currency mismatch (code: `currency_mismatch`)
- 403: Not authorized
- 404: Quote not found
- 409: Order already exists (returns existing order_id)
- 500: Database or Stripe error
- 503: Stripe not configured

---

### Admin stock (requires `ADMIN_USER_IDS`)

Auth required, and the JWT `user_id` must be listed in the `ADMIN_USER_IDS`
environment variable (comma-separated); otherwise 403 `admin_required`.

- `GET /store/admin/stock` → `{ "products": [{ "id", "name", "stock_quantity", "in_stock" }] }`
- `PUT /store/admin/stock/:product_id` with `{ "stock_quantity": 1000 }` (set) or
  `{ "delta": -5 }` (atomic adjust; 400 `negative_stock` if it would go below 0)
  → `{ "product": { "id", "stock_quantity", "in_stock" } }`

## Catalog

### GET /catalog
List catalog items (public)
```
Response: {
  "catalog": [
    {
      "id": 1,
      "title": "Product Name",
      "description": "Description",
      "image_url": "https://...",
      "url": "https://..."
    }
  ]
}
```

### GET /catalog/:productId
Get catalog item detail (public)
```
Response: {
  "product": {
    "id": 1,
    "title": "Product Name",
    "description": "Description",
    "image_url": "https://...",
    "url": "https://..."
  }
}
```

---

## Firmware/OTA

### GET /firmware/info
Get firmware info (public)
```
Response: {
  "info": {
    "version": "1.0.0",
    "releases": [...]
  }
}
```

### GET /firmware/:deviceType/version
Get latest version for device type (public)
```
Path params: deviceType = "penlightwaver" | "crackerpopper"
Response: {
  "version": "1.2.3",
  "url": "https://...",
  "checksum": "abc123..."
}
```

### GET /firmware/:deviceType/latest.bin
Download latest firmware binary (public)
```
Path params: deviceType = "penlightwaver" | "crackerpopper"
Response: Binary file
```

---

## Provision

### POST /provision/start
Start device provisioning session (auth required)
```
Headers: Authorization: Bearer <token>
Body: {
  "device_id": "device-abc123"
}
Response: {
  "session_id": "sess-xyz789",
  "provisioning_url": "https://..."
}
```

### GET /provision/status/:sessionId
Get provisioning status (auth required)
```
Headers: Authorization: Bearer <token>
Response: {
  "status": "active" | "claimed" | "expired",
  "device_id": "device-abc123",
  "expires_at": "2024-10-01T10:30:00Z"
}
```

### POST /provision/announce
Device announces itself for provisioning (public)
```
Body: {
  "device_id": "device-abc123",
  "device_type": "penlightwaver",
  "hostname": "device-abc123.local"
}
Response: {
  "status": "announced"
}
```

---

## Contact

### POST /contact
Send contact/feedback message (public)
```
Body: {
  "name": "John Doe",
  "email": "john@example.com",
  "subject": "Feedback",
  "message": "Great product!"
}
Response: {
  "message": "Message sent successfully"
}
```

---

## Health

### GET /health
API health check (public)
```
Response: {
  "status": "ok",
  "mqtt": "127.0.0.1:1883",
  "database": "ok"
}
```

### GET /debug/db-test
Test database connection (public)
```
Response: {
  "config": { "host": "127.0.0.1", "user": "smartdevice", "database": "smartdevice" },
  "connection": "success",
  "devices": [...]
}
```

---

## Notes

- ⭐ SSO endpoints: `/auth/user/register` and `/auth/taucho/exchange`
- `(auth required)`: Include `Authorization: Bearer <token>` header
- `(public)`: No authentication needed
- All endpoints return JSON unless specified otherwise
- Timestamps in ISO 8601 format
