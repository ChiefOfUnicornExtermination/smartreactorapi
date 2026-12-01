# Shopping System Implementation Analysis

## Current Status

### ✅ Completed
- **Product browsing** (`GET /store/products`)
  - Language and country selection
  - Multi-language support (en, ja, es, fr, de, zh-TW, ko)
  - Price handling with currency fallback
  - Product images with ordering
  
- **Stripe integration**
  - Stripe SDK installed (`stripe` v17.7.0)
  - Basic dependencies in place

- **Quote calculation** (`POST /store/quote`)
  - Subtotal calculation for cart items
  - Currency validation
  - Stock verification
  - No shipping/tax yet

### ❌ Not Implemented (Payment Disabled)
- **Shipping endpoints** - Currently returns 503
  - `POST /store/shipping-quotes` - Get shipping options for address
  - `POST /store/shipping-quotes/:id/select` - Select shipping option
  
- **Checkout endpoints** - Currently returns 503
  - `POST /store/payment-intent` - Create Stripe payment intent
  - `POST /store/orders` - Finalize order

## Implementation Plan

### Phase 1: Database Schema
Add new tables to support shipping and checkout workflow:

1. **shipping_quotes** - Store shipping quote requests
   - id (UUID or auto-increment)
   - customer_id (FK to users)
   - expires_at (timestamp)
   - currency (3-char code)
   - subtotal_minor (integer)
   - shipping_address (JSON or separate fields)
   - status (active, expired, closed)
   - created_at

2. **shipping_options** - Shipping choices for a quote
   - id (UUID or auto-increment)
   - shipping_quote_id (FK)
   - carrier_id (string: "standard", "express", etc.)
   - label (string: "Standard", "Express", etc.)
   - shipping_minor (integer)
   - estimated_delivery_min_days
   - estimated_delivery_max_days
   - created_at

3. **checkout_quotes** - Final quotes after shipping selection
   - id (UUID or auto-increment)
   - customer_id (FK to users)
   - expires_at (timestamp)
   - currency (3-char code)
   - subtotal_minor (integer)
   - shipping_minor (integer)
   - tax_minor (integer, nullable)
   - total_minor (integer)
   - shipping_address (JSON)
   - shipping_option_id (FK to shipping_options)
   - cart_items (JSON array of {product_id, quantity})
   - status (active, expired, payment_started, complete)
   - created_at

4. **shipping_quotes_items** - Cart items for each shipping quote
   - shipping_quote_id (FK)
   - product_id (FK)
   - quantity (integer)

### Phase 2: Address Validation Service
Create helper functions to:
- Validate required fields (name, address_line1, city, postal_code, country)
- Validate country code format
- Return structured validation errors

### Phase 3: Shipping Quotes Endpoint
`POST /store/shipping-quotes`

**Request:**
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

**Logic:**
1. Validate input (address fields, cart items)
2. Get product prices for the destination country
3. Calculate subtotal (same as /store/quote)
4. Determine shipping options based on country and total weight
5. Create shipping_quote record
6. Create shipping_options records
7. Return quote with options

**Response:**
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

### Phase 4: Shipping Selection Endpoint
`POST /store/shipping-quotes/:shipping_quote_id/select`

**Request:**
```json
{ "shipping_option_id": "standard" }
```

**Logic:**
1. Validate shipping_quote exists and is not expired
2. Verify user owns the quote
3. Validate shipping_option_id is valid for this quote
4. Calculate tax (if applicable for the country)
5. Create checkout_quote record
6. Return final totals

**Response:**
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

### Phase 5: Payment Intent Endpoint
`POST /store/payment-intent`

**Request:**
```json
{ "checkout_quote_id": "cq_example" }
```

**Logic:**
1. Validate checkout_quote exists and is not expired
2. Verify user owns the quote
3. Verify stock availability for all items
4. Verify prices haven't changed significantly
5. Create Stripe Payment Intent with verified amount
6. Store payment_intent_id in checkout_quote
7. Return client secret for frontend

**Response:**
```json
{
  "clientSecret": "pi_example_secret_example",
  "intentId": "pi_example",
  "currency": "EUR",
  "amount_minor": 7590
}
```

### Phase 6: Orders Endpoint
`POST /store/orders`

**Request:**
```json
{
  "checkout_quote_id": "cq_example",
  "payment_intent_id": "pi_example",
  "customer": {
    "name": "Example Customer",
    "email": "customer@example.com"
  }
}
```

**Logic:**
1. Validate checkout_quote exists and hasn't expired
2. Verify user owns the quote
3. Get checkout_quote details
4. Verify payment_intent status is succeeded
5. Reserve/decrement stock for items
6. Create order records (one per product)
7. Mark checkout_quote as complete
8. Return order confirmation

**Response:**
```json
{
  "status": "success",
  "order_id": "ABCDEFGH"
}
```

## Shipping Options Strategy

For MVP, implement 2 static options based on country:
- **Standard**: 3-5 business days, €5.00 (or equivalent)
- **Express**: 1-2 business days, €10.00 (or equivalent)

Future: Integrate with actual shipping provider API (EasyPost, etc.)

## Tax Strategy

For MVP, implement simplified tax:
- EU countries: Apply 20% VAT on subtotal + shipping
- Other countries: No tax

Future: Use TaxJar or similar API

## Error Handling

Define error codes for:
- Invalid address fields (`address_validation_error`)
- Unsupported shipping country (`shipping_unavailable`)
- Changed/expired quotes (`quote_expired`)
- Stock unavailable (`stock_unavailable`)
- Price changed (`price_changed`)
- Payment failed (`payment_failed`)

## Security Considerations

✅ **MUST:**
- Verify user owns quote/order
- Validate amounts on server (never trust client)
- Verify payment succeeded with Stripe before creating order
- Use idempotency keys for payment creation
- Prevent duplicate orders from same payment
- Verify currency consistency throughout flow

## Next Steps

1. Create database schema migrations
2. Create address validation helper
3. Implement shipping-quotes endpoint
4. Implement shipping selection endpoint
5. Implement payment-intent endpoint
6. Implement orders endpoint
7. Add comprehensive tests
8. Test full end-to-end flow
