-- orders table for MariaDB (used by routes/store.js and routes/stripe-webhook.js).
-- One row per product in an order; rows of one order share order_id.
-- Foreign key column types are copied from users.id / products.id (avoids errno 150).
-- Safe to re-run. If `orders` already exists it is left unchanged, apart from adding
-- the idempotency index that guarantees one row per (payment intent, product).

USE smartdevice;

SET @uid_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'id');
SET @pid_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'id');

SET @sql = CONCAT('
CREATE TABLE IF NOT EXISTS orders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id VARCHAR(16) NOT NULL,
  customer_id ', @uid_type, ' NOT NULL,
  customer_name VARCHAR(255) NOT NULL,
  customer_email VARCHAR(255) NOT NULL,
  shipping_address VARCHAR(512) NOT NULL,
  shipping_city VARCHAR(255) NOT NULL,
  shipping_postalcode VARCHAR(20) NOT NULL,
  shipping_country CHAR(2) NOT NULL,
  payment VARCHAR(255) NOT NULL COMMENT ''Stripe payment intent id'',
  product_id ', @pid_type, ' NOT NULL,
  quantity INT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT ''pending'',
  carrier_code VARCHAR(50) NULL,
  easypost_rate_id VARCHAR(255) NULL,
  easypost_shipment_id VARCHAR(255) NULL,
  tracking_code VARCHAR(255) NULL,
  tracking_url VARCHAR(512) NULL,
  label_url VARCHAR(512) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_orders_payment_product (payment, product_id),
  KEY idx_orders_order_id (order_id),
  KEY idx_orders_customer (customer_id),
  CONSTRAINT fk_orders_customer_id FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_orders_product_id FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Pre-existing orders tables: enforce idempotency (fails only if duplicate rows exist; clean them first).
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_payment_product ON orders (payment, product_id);

-- Pre-existing orders tables: shipping fulfilment columns.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS carrier_code VARCHAR(50) NULL,
  ADD COLUMN IF NOT EXISTS easypost_rate_id VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS easypost_shipment_id VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS tracking_code VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS tracking_url VARCHAR(512) NULL,
  ADD COLUMN IF NOT EXISTS label_url VARCHAR(512) NULL;

-- Shipment id of the EasyPost quote (needed with easypost_rate_id to buy a label).
ALTER TABLE shipping_options ADD COLUMN IF NOT EXISTS easypost_shipment_id VARCHAR(255) NULL;
