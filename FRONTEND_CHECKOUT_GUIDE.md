# Shopping Cart Checkout - Frontend Integration Guide

## Overview

The shopping cart is now fully functional! This guide shows you how to integrate the new checkout endpoints into your frontend.

---

## Checkout Flow

The complete checkout flow has 4 main steps:

```
1. Get Shipping Options
   POST /store/shipping-quotes
   ↓
2. Select Shipping & Get Final Total
   POST /store/shipping-quotes/:id/select
   ↓
3. Create Stripe Payment
   POST /store/payment-intent
   ↓
4. Finalize Order
   POST /store/orders
```

---

## Step 1: Get Shipping Options

**When:** After customer enters their shipping address

```javascript
const response = await fetch('/store/shipping-quotes', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${userToken}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    items: [
      { product_id: 1, quantity: 2 },
      { product_id: 3, quantity: 1 }
    ],
    shipping_address: {
      name: 'John Doe',
      address_line1: '123 Main Street',
      address_line2: 'Apt 4B',      // optional
      city: 'Paris',
      region: null,                 // optional (province/state)
      postal_code: '75001',
      country: 'FR'                 // ISO 2-letter code
    }
  })
});

if (!response.ok) {
  const error = await response.json();
  // Show error to user
  console.error('Shipping error:', error);
  // If error.fields, show field validation errors
  if (error.fields) {
    Object.entries(error.fields).forEach(([field, msg]) => {
      showFieldError(field, msg);
    });
  }
  return;
}

const quote = await response.json();
// quote.shipping_quote_id - Save this!
// quote.shipping_options - Show these to customer
// quote.expires_at - Quote expires in 15 minutes
// quote.subtotal_minor - Subtotal in minor units
// quote.currency - Currency code (e.g., 'EUR')
```

**Response:**
```json
{
  "shipping_quote_id": "sq_a1b2c3d4e5f6",
  "expires_at": "2027-01-02T00:15:00.000Z",
  "currency": "EUR",
  "subtotal_minor": 6400,
  "shipping_options": [
    {
      "id": "so_e5f6g7h8i9j0",
      "label": "Standard Shipping (3-5 days)",
      "shipping_minor": 500,
      "estimated_delivery_min_days": 3,
      "estimated_delivery_max_days": 5
    },
    {
      "id": "so_k1l2m3n4o5p6",
      "label": "Express Shipping (1-2 days)",
      "shipping_minor": 1200,
      "estimated_delivery_min_days": 1,
      "estimated_delivery_max_days": 2
    }
  ]
}
```

**UI Display:**
- Show shipping options to customer
- Display cost (shipping_minor / 100 for most currencies)
- Display estimated delivery days

---

## Step 2: Select Shipping & Get Final Total

**When:** Customer selects a shipping option

```javascript
const checkoutResponse = await fetch(
  `/store/shipping-quotes/${quote.shipping_quote_id}/select`,
  {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${userToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      shipping_option_id: selectedOption.id
    })
  }
);

if (!checkoutResponse.ok) {
  const error = await checkoutResponse.json();
  if (error.code === 'quote_expired') {
    // Quote expired, restart checkout
    alert('Quote expired. Please restart checkout.');
    // Go back to Step 1
  }
  console.error('Checkout error:', error);
  return;
}

const checkout = await checkoutResponse.json();
// Now we have the final totals!
// checkout.checkout_quote_id - Save this!
// checkout.total_minor - FINAL AMOUNT TO CHARGE
// checkout.currency - Currency (matches shipping quote)
// checkout.expires_at - Quote expires in 10 minutes
```

**Response:**
```json
{
  "checkout_quote_id": "cq_m3n4o5p6q7r8",
  "expires_at": "2027-01-02T00:10:00.000Z",
  "currency": "EUR",
  "subtotal_minor": 6400,
  "shipping_minor": 500,
  "tax_minor": 1380,
  "total_minor": 8280
}
```

**UI Display:**
- Show order summary
  - Subtotal: €64.00
  - Shipping: €5.00
  - Tax: €13.80
  - **Total: €82.80**
- "Proceed to Payment" button

---

## Step 3: Create Stripe Payment

**When:** Customer clicks "Pay Now"

```javascript
// First, create payment intent on server
const intentResponse = await fetch('/store/payment-intent', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${userToken}`,
    'Content-Type': 'application/json',
    'Idempotency-Key': generateUniqueKey() // Recommended
  },
  body: JSON.stringify({
    checkout_quote_id: checkout.checkout_quote_id
  })
});

if (!intentResponse.ok) {
  const error = await intentResponse.json();
  console.error('Payment error:', error);
  alert('Unable to process payment. Please try again.');
  return;
}

const paymentIntent = await intentResponse.json();
// paymentIntent.clientSecret - Use with Stripe.js
// paymentIntent.amount_minor - Confirm this matches total
// paymentIntent.currency - Confirm this matches quote
```

**Response:**
```json
{
  "clientSecret": "pi_example_secret_12345...",
  "intentId": "pi_example",
  "currency": "eur",
  "amount_minor": 8280
}
```

**Stripe.js Integration:**
```javascript
// Assuming you have Stripe initialized
const stripe = Stripe('pk_test_...'); // Public key
const elements = stripe.elements();
const cardElement = elements.create('card');
cardElement.mount('#card-element');

// Confirm payment
const { paymentIntent, error } = await stripe.confirmCardPayment(
  paymentIntent.clientSecret,
  {
    payment_method: {
      card: cardElement,
      billing_details: {
        name: 'John Doe',
        email: 'john@example.com'
      }
    }
  }
);

if (error) {
  console.error('Payment failed:', error.message);
  alert('Payment failed: ' + error.message);
  return;
}

if (paymentIntent.status === 'succeeded') {
  // Payment succeeded! Proceed to Step 4
  console.log('Payment successful:', paymentIntent.id);
} else if (paymentIntent.status === 'processing') {
  // Payment is processing
  console.log('Payment is processing...');
}
```

---

## Step 4: Finalize Order

**When:** Stripe payment succeeds

```javascript
const orderResponse = await fetch('/store/orders', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${userToken}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    checkout_quote_id: checkout.checkout_quote_id,
    payment_intent_id: paymentIntent.id,
    customer: {
      name: 'John Doe',
      email: 'john@example.com'
    }
  })
});

if (!orderResponse.ok) {
  const error = await orderResponse.json();
  if (error.code === 'stock_unavailable') {
    alert('Item is no longer available. Please restart checkout.');
  } else if (error.code === 'amount_mismatch') {
    alert('Price changed. Please restart checkout.');
  } else {
    alert('Order creation failed. Please contact support.');
  }
  console.error('Order error:', error);
  return;
}

const order = await orderResponse.json();
// order.order_id - Display this to customer!
// order.status - Should be 'success'

// Order is complete!
showOrderConfirmation(order.order_id);
```

**Response:**
```json
{
  "status": "success",
  "order_id": "ABCDEF12"
}
```

**UI Display:**
- Show "Order Confirmed" message
- Display order ID: ABCDEF12
- Show "Thank you for your purchase"
- Link to order tracking or account page

---

## Error Handling

### Address Validation Errors

When creating shipping quote fails with address validation:

```javascript
if (response.status === 400) {
  const error = await response.json();
  
  if (error.fields) {
    // Field-level errors from address validation
    Object.entries(error.fields).forEach(([field, message]) => {
      setFieldError(field, message);
    });
    // Examples:
    // { name: "name is required" }
    // { postal_code: "postal_code is too long (max 20 characters)" }
  }
}
```

### Common Error Codes

```
address_validation_error  → Fix address fields
stock_unavailable         → Item no longer available
product_pricing_error     → Product price not configured
mixed_currencies          → Products in different currencies
quote_expired             → Restart checkout (15 min timeout)
invalid_payment_intent    → Payment method failed
payment_not_succeeded     → Payment not completed
amount_mismatch           → Price changed
currency_mismatch         → Currency mismatch
```

---

## Best Practices

### ✅ DO:

1. **Save quote IDs at each step**
   - You need them for the next step

2. **Display expiration times**
   - Shipping quotes expire in 15 minutes
   - Checkout quotes expire in 10 minutes

3. **Regenerate if expired**
   - If quote expires, restart checkout
   - Don't proceed with expired quotes

4. **Verify amounts before payment**
   - Display final total before Stripe payment
   - Confirm amount with customer

5. **Use Idempotency-Key for payment**
   - Prevents duplicate charges on network retry
   - Use same key for same payment attempt

6. **Show field validation errors**
   - Address validation provides field-level errors
   - Display to customer for correction

7. **Handle async payment confirmation**
   - Some payments take time to process
   - Don't assume instant success

### ❌ DON'T:

1. **Don't use old quotes**
   - If expired, request new quote

2. **Don't modify amounts**
   - Server calculates all amounts
   - Never trust client-side calculations

3. **Don't skip the server steps**
   - Payment intent MUST be created on server
   - Order MUST be created on server

4. **Don't retry indefinitely**
   - Set reasonable retry limits
   - Contact support after a few attempts

5. **Don't store payment secrets**
   - clientSecret is for immediate use
   - Never save to localStorage/DB

---

## Complete Example

```javascript
async function completeCheckout() {
  try {
    // Step 1: Get shipping options
    const quoteRes = await fetch('/store/shipping-quotes', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: cart, shipping_address: address })
    });
    if (!quoteRes.ok) throw new Error('Shipping error');
    const quote = await quoteRes.json();
    
    // Show shipping options to customer...
    const selectedOption = await getUserSelection(); // Modal, radio buttons, etc.
    
    // Step 2: Select shipping
    const checkoutRes = await fetch(
      `/store/shipping-quotes/${quote.shipping_quote_id}/select`,
      {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ shipping_option_id: selectedOption.id })
      }
    );
    if (!checkoutRes.ok) throw new Error('Checkout error');
    const checkout = await checkoutRes.json();
    
    // Show final total to customer...
    showTotal(checkout.total_minor, checkout.currency);
    
    // Step 3: Create payment intent
    const intentRes = await fetch('/store/payment-intent', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ checkout_quote_id: checkout.checkout_quote_id })
    });
    if (!intentRes.ok) throw new Error('Payment intent error');
    const intent = await intentRes.json();
    
    // Confirm with Stripe
    const { paymentIntent, error } = await stripe.confirmCardPayment(intent.clientSecret, {
      payment_method: { card: cardElement, billing_details: { name, email } }
    });
    if (error) throw new Error(`Payment failed: ${error.message}`);
    
    // Step 4: Create order
    const orderRes = await fetch('/store/orders', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        checkout_quote_id: checkout.checkout_quote_id,
        payment_intent_id: paymentIntent.id,
        customer: { name, email }
      })
    });
    if (!orderRes.ok) throw new Error('Order creation error');
    const order = await orderRes.json();
    
    // Success!
    showOrderConfirmation(order.order_id);
  } catch (error) {
    console.error('Checkout failed:', error);
    showError(error.message);
  }
}
```

---

## Support

For detailed API documentation, see:
- `API_ENDPOINTS.md` - Full endpoint reference
- `SHOPPING_SYSTEM_COMPLETE.md` - Implementation guide

For questions or issues:
- Check error codes above
- Review the complete examples
- Check server logs for detailed errors
