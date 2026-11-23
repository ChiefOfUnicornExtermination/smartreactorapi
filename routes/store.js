const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { getProducts, requestCountry, requestLanguage } = require('../services/store-products');

const router = express.Router();

async function readProducts(req, res, productId) {
  const country = requestCountry(req.query.country);
  if (!country) return res.status(400).json({ error: 'country must be a two-letter country code' });
  const language = requestLanguage(req);
  res.vary('Accept-Language');
  let conn;
  try {
    conn = await req.app.locals.db.getConnection();
    const products = await getProducts(conn, language, country, productId);
    if (productId !== undefined) {
      if (!products.length) return res.status(404).json({ error: 'Product not found' });
      return res.json({ product: products[0] });
    }
    return res.json({ products });
  } catch (err) {
    console.error('[STORE_PRODUCTS] Error:', err.message);
    return res.status(500).json({ error: 'Unable to load products' });
  } finally {
    if (conn) conn.release();
  }
}

router.get('/products', (req, res) => readProducts(req, res));
router.get('/products/:product_id', (req, res) => readProducts(req, res, req.params.product_id));

router.post('/quote', authMiddleware, async (req, res) => {
  const { country: countryInput, items } = req.body || {};
  const country = countryInput === undefined ? null : requestCountry(countryInput);
  if (!country) return res.status(400).json({ error: 'country must be a two-letter country code' });
  if (!Array.isArray(items) || !items.length || items.length > 100 ||
      items.some(item => !item || !Number.isSafeInteger(item.product_id) || item.product_id <= 0 ||
        !Number.isSafeInteger(item.quantity) || item.quantity <= 0 || item.quantity > 10000) ||
      new Set(items.map(item => item.product_id)).size !== items.length) {
    return res.status(400).json({ error: 'items must contain unique product IDs and positive quantities' });
  }
  let conn;
  try {
    conn = await req.app.locals.db.getConnection();
    const products = await getProducts(conn, requestLanguage(req), country);
    const byId = new Map(products.map(product => [product.id, product]));
    let currency = null;
    let subtotal = 0;
    const lines = [];
    for (const item of items) {
      const product = byId.get(item.product_id);
      if (!product || product.amount_minor === null) {
        return res.status(400).json({ error: `No price available for product ${item.product_id}` });
      }
      if (item.quantity > product.stock_quantity) {
        return res.status(400).json({ error: `Insufficient stock for product ${item.product_id}` });
      }
      if (currency && currency !== product.currency) {
        return res.status(400).json({ error: 'Products resolve to different currencies for this country' });
      }
      currency = product.currency;
      const lineTotal = product.amount_minor * item.quantity;
      subtotal += lineTotal;
      if (!Number.isSafeInteger(subtotal)) {
        return res.status(400).json({ error: 'Order subtotal is too large' });
      }
      lines.push({ product_id: product.id, quantity: item.quantity, unit_amount_minor: product.amount_minor, amount_minor: lineTotal });
    }
    return res.json({
      country, currency, items: lines, subtotal_minor: subtotal,
      shipping_minor: null, tax_minor: null, total_minor: null, checkout_available: false
    });
  } catch (err) {
    console.error('[STORE_QUOTE] Error:', err.message);
    return res.status(500).json({ error: 'Unable to calculate product subtotal' });
  } finally {
    if (conn) conn.release();
  }
});

// Checkout must stay disabled until shipping and tax can be calculated and verified.
function checkoutUnavailable(req, res) {
  return res.status(503).json({ error: 'Checkout is unavailable until shipping and tax are implemented' });
}

router.post('/payment-intent', authMiddleware, checkoutUnavailable);
router.post('/orders', authMiddleware, checkoutUnavailable);

module.exports = router;
