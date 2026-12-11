-- DEPRECATED / DO NOT RUN ON MARIADB: use SHOPPING_SYSTEM_MIGRATION_MARIADB.sql instead.
-- This file hard-codes BIGINT column types and fails with errno 150 when they differ from users.id/products.id.
-- It also lacks the EasyPost columns (service_code, easypost_rate_id).

-- Shopping System Schema Extension
-- Adds tables for shipping quotes, checkout quotes, and order finalization

USE smartdevice;

-- Shipping quotes: temporary quotes for shipping options
CREATE TABLE IF NOT EXISTS shipping_quotes (
  id VARCHAR(32) NOT NULL,
  customer_id BIGINT NOT NULL,
  currency CHAR(3) NOT NULL,
  subtotal_minor INT UNSIGNED NOT NULL,
  country_code CHAR(2) NOT NULL,
  shipping_address_name VARCHAR(255) NOT NULL,
  shipping_address_line1 VARCHAR(255) NOT NULL,
  shipping_address_line2 VARCHAR(255) NULL,
  shipping_address_city VARCHAR(255) NOT NULL,
  shipping_address_region VARCHAR(255) NULL,
  shipping_address_postal_code VARCHAR(20) NOT NULL,
  status ENUM('active', 'expired', 'closed') NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_shipping_quotes_customer (customer_id),
  KEY idx_shipping_quotes_created_at (created_at),
  CONSTRAINT fk_shipping_quotes_customer_id
    FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cart items in a shipping quote
CREATE TABLE IF NOT EXISTS shipping_quotes_items (
  shipping_quote_id VARCHAR(32) NOT NULL,
  product_id INT NOT NULL,
  quantity INT NOT NULL,
  unit_amount_minor INT UNSIGNED NOT NULL,
  PRIMARY KEY (shipping_quote_id, product_id),
  CONSTRAINT fk_shipping_quotes_items_quote
    FOREIGN KEY (shipping_quote_id) REFERENCES shipping_quotes (id) ON DELETE CASCADE,
  CONSTRAINT fk_shipping_quotes_items_product
    FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Shipping options: available choices for a quote
CREATE TABLE IF NOT EXISTS shipping_options (
  id VARCHAR(32) NOT NULL,
  shipping_quote_id VARCHAR(32) NOT NULL,
  carrier_code VARCHAR(50) NOT NULL,
  label VARCHAR(100) NOT NULL,
  shipping_minor INT UNSIGNED NOT NULL,
  estimated_delivery_min_days INT UNSIGNED NOT NULL,
  estimated_delivery_max_days INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_shipping_options_quote (shipping_quote_id),
  CONSTRAINT fk_shipping_options_quote
    FOREIGN KEY (shipping_quote_id) REFERENCES shipping_quotes (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Checkout quotes: final quotes with shipping selected and totals calculated
CREATE TABLE IF NOT EXISTS checkout_quotes (
  id VARCHAR(32) NOT NULL,
  customer_id BIGINT NOT NULL,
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
  status ENUM('active', 'expired', 'payment_processing', 'completed', 'cancelled') NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_checkout_quotes_customer (customer_id),
  KEY idx_checkout_quotes_payment_intent (payment_intent_id),
  KEY idx_checkout_quotes_created_at (created_at),
  UNIQUE KEY uq_checkout_quotes_payment_intent (payment_intent_id),
  CONSTRAINT fk_checkout_quotes_customer_id
    FOREIGN KEY (customer_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_checkout_quotes_shipping_quote
    FOREIGN KEY (shipping_quote_id) REFERENCES shipping_quotes (id) ON DELETE RESTRICT,
  CONSTRAINT fk_checkout_quotes_shipping_option
    FOREIGN KEY (shipping_option_id) REFERENCES shipping_options (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cart items in a checkout quote (copy from shipping quote for validation)
CREATE TABLE IF NOT EXISTS checkout_quotes_items (
  checkout_quote_id VARCHAR(32) NOT NULL,
  product_id INT NOT NULL,
  quantity INT NOT NULL,
  unit_amount_minor INT UNSIGNED NOT NULL,
  PRIMARY KEY (checkout_quote_id, product_id),
  CONSTRAINT fk_checkout_quotes_items_quote
    FOREIGN KEY (checkout_quote_id) REFERENCES checkout_quotes (id) ON DELETE CASCADE,
  CONSTRAINT fk_checkout_quotes_items_product
    FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Index for cleanup queries (find expired quotes)
CREATE INDEX idx_shipping_quotes_expires_at ON shipping_quotes (expires_at);
CREATE INDEX idx_checkout_quotes_expires_at ON checkout_quotes (expires_at);
