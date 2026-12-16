const SUPPORTED_LANGUAGES = ['en', 'ja', 'es', 'fr', 'de', 'zh-TW', 'ko'];

function selectLanguage(value) {
  const requested = (value || '').trim().split(';')[0].toLowerCase();
  const exact = SUPPORTED_LANGUAGES.find(language => language.toLowerCase() === requested);
  if (exact) return exact;
  const base = requested.split('-')[0];
  if (base === 'zh') return 'zh-TW';
  return SUPPORTED_LANGUAGES.includes(base) ? base : 'en';
}

function requestLanguage(req) {
  if (typeof req.query.lang === 'string') return selectLanguage(req.query.lang);
  return selectLanguage((req.get('accept-language') || '').split(',')[0]);
}

function requestCountry(value) {
  if (value === undefined) return 'US';
  if (typeof value !== 'string' || !/^[a-zA-Z]{2}$/.test(value)) return null;
  return value.toUpperCase();
}

function priceFromMinor(amount, currency) {
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  return Number(amount) / (10 ** digits);
}

async function getProducts(conn, language, country, productId) {
  const countries = await conn.query(
    'SELECT currency FROM store_countries WHERE country_code = ?', [country]
  );
  const currency = countries.length ? countries[0].currency : 'USD';
  const params = [language, country, currency];
  let where = '';
  if (productId !== undefined) {
    where = ' WHERE p.id = ?';
    params.push(productId);
  }
  const rows = await conn.query(`
    SELECT p.id, p.is_new, p.featured_order, p.stock_quantity,
      COALESCE(t.name, en.name) AS name,
      CASE WHEN t.product_id IS NOT NULL THEN t.description ELSE en.description END AS description,
      CASE WHEN t.product_id IS NOT NULL THEN t.language
           WHEN en.product_id IS NOT NULL THEN en.language ELSE NULL END AS language,
      COALESCE(cp.currency, preferred.currency, usd.currency) AS currency,
      COALESCE(cp.amount_minor, preferred.amount_minor, usd.amount_minor) AS amount_minor
    FROM products p
    LEFT JOIN product_translations t ON t.product_id = p.id AND t.language = ?
    LEFT JOIN product_translations en ON en.product_id = p.id AND en.language = 'en'
    LEFT JOIN product_country_prices cp ON cp.product_id = p.id AND cp.country_code = ?
    LEFT JOIN product_currency_prices preferred ON preferred.product_id = p.id AND preferred.currency = ?
    LEFT JOIN product_currency_prices usd ON usd.product_id = p.id AND usd.currency = 'USD'
    ${where}
    ORDER BY p.id`, params);
  const images = await conn.query(`
    SELECT product_id, id, image_url, sort_order FROM product_images
    ${productId !== undefined ? 'WHERE product_id = ?' : ''}
    ORDER BY product_id, sort_order, id`, productId !== undefined ? [productId] : []);
  const imagesByProduct = new Map();
  for (const image of images) {
    if (!imagesByProduct.has(image.product_id)) imagesByProduct.set(image.product_id, []);
    imagesByProduct.get(image.product_id).push({
      id: image.id, image_url: image.image_url, sort_order: image.sort_order
    });
  }
  return rows.map(row => {
    const productImages = imagesByProduct.get(row.id) || [];
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      language: row.language,
      price: row.amount_minor === null ? null : priceFromMinor(row.amount_minor, row.currency),
      currency: row.currency,
      amount_minor: row.amount_minor === null ? null : Number(row.amount_minor),
      image_url: productImages.length ? productImages[0].image_url : null,
      images: productImages,
      is_new: row.is_new,
      featured_order: row.featured_order,
      ...stockFields(row.stock_quantity)
    };
  });
}

// NULL, negative or non-numeric stock counts as 0 (unavailable).
function normalizeStock(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function stockFields(value) {
  const stock = normalizeStock(value);
  return { stock_quantity: stock, stock, in_stock: stock >= 1, available: stock >= 1 };
}

// Returns null if the cart is fully in stock, else the first offending line.
function findStockShortage(items, byId) {
  for (const item of items) {
    const product = byId.get(item.product_id);
    const available = product ? normalizeStock(product.stock_quantity) : 0;
    if (item.quantity > available) return { product_id: item.product_id, available };
  }
  return null;
}

function stockError(shortage) {
  return {
    error: shortage.available < 1
      ? `Product ${shortage.product_id} is out of stock`
      : `Only ${shortage.available} of product ${shortage.product_id} available`,
    code: 'stock_unavailable',
    product_id: shortage.product_id,
    available: shortage.available
  };
}

module.exports = {
  getProducts, requestCountry, requestLanguage,
  normalizeStock, stockFields, findStockShortage, stockError
};
