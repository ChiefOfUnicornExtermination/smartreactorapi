const test = require('node:test');
const assert = require('node:assert/strict');
const mariadb = require('mariadb');
const { getProducts } = require('../services/store-products');

test('store product queries resolve translations, prices, and images in MariaDB', {
  skip: process.env.STORE_TEST_DB !== '1'
}, async () => {
  require('dotenv').config();
  const host = process.env.DB_HOST || 'localhost';
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('Database integration test requires a local database');
  }
  const conn = await mariadb.createConnection({
    host,
    user: process.env.DB_USER || 'smartdevice',
    password: process.env.DB_PASSWORD || 'password',
    database: 'smartdevice'
  });
  try {
    await conn.query('CREATE TEMPORARY TABLE products (id INT PRIMARY KEY, is_new INT, featured_order INT, stock_quantity INT)');
    await conn.query('CREATE TEMPORARY TABLE product_translations (product_id INT, language VARCHAR(16), name VARCHAR(255), description TEXT)');
    await conn.query('CREATE TEMPORARY TABLE product_images (id INT, product_id INT, image_url VARCHAR(500), sort_order INT)');
    await conn.query('CREATE TEMPORARY TABLE store_countries (country_code CHAR(2), currency CHAR(3))');
    await conn.query('CREATE TEMPORARY TABLE product_country_prices (product_id INT, country_code CHAR(2), currency CHAR(3), amount_minor INT UNSIGNED)');
    await conn.query('CREATE TEMPORARY TABLE product_currency_prices (product_id INT, currency CHAR(3), amount_minor INT UNSIGNED)');
    await conn.query('INSERT INTO products VALUES (1, 0, NULL, 10), (2, 0, NULL, 10)');
    await conn.query("INSERT INTO product_translations VALUES (1, 'en', 'English', 'Description'), (1, 'fr', 'Francais', NULL), (2, 'en', 'Other', NULL)");
    await conn.query("INSERT INTO product_images VALUES (2, 1, 'back', 2), (1, 1, 'front', 1)");
    await conn.query("INSERT INTO store_countries VALUES ('FR', 'EUR'), ('DE', 'EUR'), ('JP', 'JPY'), ('GB', 'GBP')");
    await conn.query("INSERT INTO product_country_prices VALUES (1, 'DE', 'EUR', 3100)");
    await conn.query("INSERT INTO product_currency_prices VALUES (1, 'USD', 3500), (1, 'EUR', 3200), (1, 'JPY', 5000)");

    const french = await getProducts(conn, 'fr', 'FR', 1);
    assert.equal(french[0].name, 'Francais');
    assert.equal(french[0].description, null);
    assert.equal(french[0].price, 32);
    assert.deepEqual(french[0].images.map(image => image.image_url), ['front', 'back']);
    const german = await getProducts(conn, 'de', 'DE', 1);
    assert.equal(german[0].name, 'English');
    assert.equal(german[0].language, 'en');
    assert.equal(german[0].price, 31);
    const japanese = await getProducts(conn, 'ja', 'JP', 1);
    assert.equal(japanese[0].price, 5000);
    const british = await getProducts(conn, 'en', 'GB', 1);
    assert.equal(british[0].currency, 'USD');
    assert.equal(british[0].price, 35);
    const other = await getProducts(conn, 'en', 'ZZ');
    assert.equal(other[0].currency, 'USD');
    assert.equal(other[0].price, 35);
    assert.equal(other[1].price, null);
  } finally {
    await conn.end();
  }
});
