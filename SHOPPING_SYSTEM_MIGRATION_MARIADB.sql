-- Shopping system schema for MariaDB (includes the EasyPost columns).
-- Foreign key column types are copied from the real users.id / products.id,
-- which avoids "errno: 150 Foreign key constraint is incorrectly formed".
-- Safe to re-run.

USE smartdevice;

SET @uid_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'id');
SET @pid_type = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'id');

-- Both must be non-NULL, otherwise users/products does not exist in this database.
SELECT @uid_type AS users_id_type, @pid_type AS products_id_type;

-- shipping_quotes
SET @sql = CONCAT('
CREATE TABLE IF NOT EXISTS shipping_quotes (
  id VARCHAR(32) NOT NULL,
  customer_id ', @uid_type, ' NOT NULL,
  currency CHAR(3) NOT NULL,
  subtotal_minor INT UNSIGNED NOT NULL,
  country_code CHAR(2) NOT NULL,
  shipping_address_name VARCHAR(255) NOT NULL,
  shipping_address_line1 VARCHAR(255) NOT NULL,
  shipping_address_line2 VARCHAR(255) NULL,
  shipping_address_city VARCHAR(255) NOT NULL,
  shipping_address_region VARCHAR(255) NULL,
  shipping_address_postal_code VARCHAR(20) NOT NULL,
  status ENUM(''active'', ''expired'', ''closed'') NOT NULL DEFAULT ''active'',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_shipping_quotes_customer (customer_id),
  KEY idx_shipping_quotes_created_at (created_at),
  KEY idx_shipping_quotes_expires_at (expires_at),
  CONSTRAINT fk_shipping_quotes_customer_id
    FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- shipping_quotes_items
SET @sql = CONCAT('
CREATE TABLE IF NOT EXISTS shipping_quotes_items (
  shipping_quote_id VARCHAR(32) NOT NULL,
  product_id ', @pid_type, ' NOT NULL,
  quantity INT NOT NULL,
  unit_amount_minor INT UNSIGNED NOT NULL,
  PRIMARY KEY (shipping_quote_id, product_id),
  KEY idx_shipping_quotes_items_product (product_id),
  CONSTRAINT fk_shipping_quotes_items_quote
    FOREIGN KEY (shipping_quote_id) REFERENCES shipping_quotes (id) ON DELETE CASCADE,
  CONSTRAINT fk_shipping_quotes_items_product
    FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- shipping_options (with EasyPost columns)
CREATE TABLE IF NOT EXISTS shipping_options (
  id VARCHAR(32) NOT NULL,
  shipping_quote_id VARCHAR(32) NOT NULL,
  carrier_code VARCHAR(50) NOT NULL,
  service_code VARCHAR(50) NULL,
  label VARCHAR(100) NOT NULL,
  shipping_minor INT UNSIGNED NOT NULL,
  estimated_delivery_min_days INT UNSIGNED NOT NULL,
  estimated_delivery_max_days INT UNSIGNED NOT NULL,
  easypost_rate_id VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_shipping_options_quote (shipping_quote_id),
  KEY idx_shipping_options_easypost_rate_id (easypost_rate_id),
  CONSTRAINT fk_shipping_options_quote
    FOREIGN KEY (shipping_quote_id) REFERENCES shipping_quotes (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- If shipping_options already existed from an older run, add the EasyPost columns.
ALTER TABLE shipping_options
  ADD COLUMN IF NOT EXISTS service_code VARCHAR(50) NULL AFTER carrier_code,
  ADD COLUMN IF NOT EXISTS easypost_rate_id VARCHAR(255) NULL AFTER estimated_delivery_max_days;

-- checkout_quotes
SET @sql = CONCAT('
CREATE TABLE IF NOT EXISTS checkout_quotes (
  id VARCHAR(32) NOT NULL,
  customer_id ', @uid_type, ' NOT NULL,
  shipping_quote_id VARCHAR(32) NOT NULL,
  shipping_option_id VARCHAR(32) NOT NULL,
  currency CHAR(3) NOT NULL,
  subtotal_minor INT UNSIGNED NOT NULL,
  shipping_minor INT UNSIGNED NOT NULL,
  tax_minor INT UNSIGNED NOT NULL DEFAULT 0,
  total_minor INT UNSIGNED NOT NULL,
  country_code CHAR(2) NOT NULL,
  shipping_address_name VARCHAR(255) NOT NULL,
  shipping_address_line1 VARCHAR(255) NOT NULL,
  shipping_address_line2 VARCHAR(255) NULL,
  shipping_address_city VARCHAR(255) NOT NULL,
  shipping_address_region VARCHAR(255) NULL,
  shipping_address_postal_code VARCHAR(20) NOT NULL,
  payment_intent_id VARCHAR(255) NULL,
  status ENUM(''active'', ''expired'', ''payment_processing'', ''completed'', ''cancelled'') NOT NULL DEFAULT ''active'',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_checkout_quotes_payment_intent (payment_intent_id),
  KEY idx_checkout_quotes_customer (customer_id),
  KEY idx_checkout_quotes_shipping_quote (shipping_quote_id),
  KEY idx_checkout_quotes_shipping_option (shipping_option_id),
  KEY idx_checkout_quotes_created_at (created_at),
  KEY idx_checkout_quotes_expires_at (expires_at),
  CONSTRAINT fk_checkout_quotes_customer_id
    FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_checkout_quotes_shipping_quote
    FOREIGN KEY (shipping_quote_id) REFERENCES shipping_quotes (id) ON DELETE RESTRICT,
  CONSTRAINT fk_checkout_quotes_shipping_option
    FOREIGN KEY (shipping_option_id) REFERENCES shipping_options (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- checkout_quotes_items
SET @sql = CONCAT('
CREATE TABLE IF NOT EXISTS checkout_quotes_items (
  checkout_quote_id VARCHAR(32) NOT NULL,
  product_id ', @pid_type, ' NOT NULL,
  quantity INT NOT NULL,
  unit_amount_minor INT UNSIGNED NOT NULL,
  PRIMARY KEY (checkout_quote_id, product_id),
  KEY idx_checkout_quotes_items_product (product_id),
  CONSTRAINT fk_checkout_quotes_items_quote
    FOREIGN KEY (checkout_quote_id) REFERENCES checkout_quotes (id) ON DELETE CASCADE,
  CONSTRAINT fk_checkout_quotes_items_product
    FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SHOW TABLES LIKE '%quotes%';
