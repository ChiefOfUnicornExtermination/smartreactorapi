const express = require('express');
const { authMiddleware } = require('../middleware/auth');

const router = express.Router();

// Admins are listed in ADMIN_USER_IDS (comma-separated user ids), read per request.
function isAdmin(user) {
  const ids = (process.env.ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  return !!user && ids.includes(String(user.user_id));
}

function requireAdmin(req, res, next) {
  authMiddleware(req, res, () => {
    if (!isAdmin(req.user)) return res.status(403).json({ error: 'Admin access required', code: 'admin_required' });
    next();
  });
}

function parseProductId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

router.get('/', requireAdmin, async (req, res) => {
  let conn;
  try {
    conn = await req.app.locals.db.getConnection();
    const rows = await conn.query(
      `SELECT p.id, p.stock_quantity, t.name
       FROM products p LEFT JOIN product_translations t ON t.product_id = p.id AND t.language = 'en'
       ORDER BY p.id`);
    const products = rows.map(r => {
      const stock = Number(r.stock_quantity) > 0 ? Number(r.stock_quantity) : 0;
      return { id: r.id, name: r.name || null, stock_quantity: stock, in_stock: stock >= 1 };
    });
    return res.json({ products });
  } catch (err) {
    console.error('[ADMIN_STOCK] Error:', err.message);
    return res.status(500).json({ error: 'Unable to load stock' });
  } finally {
    if (conn) conn.release();
  }
});

// Body: { stock_quantity: <int >= 0> } sets the count; { delta: <non-zero int> } adjusts it atomically.
router.put('/:product_id', requireAdmin, async (req, res) => {
  const productId = parseProductId(req.params.product_id);
  const { stock_quantity: setTo, delta } = req.body || {};
  const hasSet = setTo !== undefined;
  const hasDelta = delta !== undefined;
  if (!productId) return res.status(400).json({ error: 'Invalid product id' });
  if (hasSet === hasDelta) {
    return res.status(400).json({ error: 'Provide exactly one of stock_quantity or delta' });
  }
  if (hasSet && !(Number.isSafeInteger(setTo) && setTo >= 0 && setTo <= 1000000)) {
    return res.status(400).json({ error: 'stock_quantity must be an integer between 0 and 1000000' });
  }
  if (hasDelta && !(Number.isSafeInteger(delta) && delta !== 0 && Math.abs(delta) <= 1000000)) {
    return res.status(400).json({ error: 'delta must be a non-zero integer' });
  }
  let conn;
  try {
    conn = await req.app.locals.db.getConnection();
    const result = hasSet
      ? await conn.query('UPDATE products SET stock_quantity = ? WHERE id = ?', [setTo, productId])
      : await conn.query(
        'UPDATE products SET stock_quantity = stock_quantity + ? WHERE id = ? AND stock_quantity + ? >= 0',
        [delta, productId, delta]);
    if (Number(result && result.affectedRows) !== 1) {
      const exists = await conn.query('SELECT id FROM products WHERE id = ?', [productId]);
      if (!exists.length) return res.status(404).json({ error: 'Product not found' });
      if (hasDelta) return res.status(400).json({ error: 'Adjustment would make stock negative', code: 'negative_stock' });
    }
    const rows = await conn.query('SELECT id, stock_quantity FROM products WHERE id = ?', [productId]);
    const stock = rows.length && Number(rows[0].stock_quantity) > 0 ? Number(rows[0].stock_quantity) : 0;
    console.log(`[ADMIN_STOCK] user ${req.user.user_id} updated product ${productId} -> ${stock}`);
    return res.json({ product: { id: productId, stock_quantity: stock, in_stock: stock >= 1 } });
  } catch (err) {
    console.error('[ADMIN_STOCK] Error:', err.message);
    return res.status(500).json({ error: 'Unable to update stock' });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
module.exports.isAdmin = isAdmin;
