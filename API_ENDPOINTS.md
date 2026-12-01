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
Get device status (auth required)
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

### POST /devices/:deviceId/light/on
Turn light on (auth required)
```
Headers: Authorization: Bearer <token>
Response: {
  "success": true,
  "state": "on"
}
```

### POST /devices/:deviceId/light/off
Turn light off (auth required)
```
Headers: Authorization: Bearer <token>
Response: {
  "success": true,
  "state": "off"
}
```

### POST /devices/:deviceId/motor/run
Run motor (auth required)
```
Headers: Authorization: Bearer <token>
Response: {
  "success": true,
  "state": "running"
}
```

### POST /devices/:deviceId/motor/stop
Stop motor (auth required)
```
Headers: Authorization: Bearer <token>
Response: {
  "success": true,
  "state": "stopped"
}
```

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
Start wave animation (auth required)
```
Headers: Authorization: Bearer <token>
Body: {
  "speed": 100,
  "direction": "forward"
}
Response: {
  "success": true,
  "animation": "wave"
}
```

### POST /devices/:deviceId/wave/stop
Stop wave animation (auth required)
```
Headers: Authorization: Bearer <token>
Response: {
  "success": true,
  "animation": "stopped"
}
```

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

For frontend integration and the proposed (not yet implemented) shipping
and checkout flow, see `STOREFRONT_FRONTEND_GUIDE.md`.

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
    "is_new": false, "featured_order": 1, "stock_quantity": 50
  }]
}
```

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
are rejected. Prices and stock can change after the quote.

### POST /store/payment-intent

Disabled (auth required): returns 503. Client-supplied amounts are no longer
accepted. Payment must not be re-enabled until shipping and any applicable tax
are calculated and the server binds and verifies the cart, customer, shipping
country, currency and total against the payment.

### POST /store/orders

Disabled (auth required): returns 503 until the checkout flow is implemented.

---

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
