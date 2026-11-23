-- Run against an existing database with the original products table.
-- Legacy product values are retained, but are not used by the new store API.
ALTER TABLE products
  MODIFY name VARCHAR(255) NULL,
  MODIFY price DECIMAL(10, 2) NULL;

CREATE TABLE IF NOT EXISTS product_translations (
  product_id INT NOT NULL,
  language VARCHAR(16) NOT NULL,
  name VARCHAR(255) NOT NULL,
  description TEXT NULL,
  PRIMARY KEY (product_id, language),
  FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_images (
  id INT NOT NULL AUTO_INCREMENT,
  product_id INT NOT NULL,
  image_url VARCHAR(500) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_product_images_order (product_id, sort_order, id),
  FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS store_countries (
  country_code CHAR(2) NOT NULL,
  currency CHAR(3) NOT NULL,
  PRIMARY KEY (country_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_country_prices (
  product_id INT NOT NULL,
  country_code CHAR(2) NOT NULL,
  currency CHAR(3) NOT NULL,
  amount_minor INT UNSIGNED NOT NULL,
  PRIMARY KEY (product_id, country_code),
  FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_currency_prices (
  product_id INT NOT NULL,
  currency CHAR(3) NOT NULL,
  amount_minor INT UNSIGNED NOT NULL,
  PRIMARY KEY (product_id, currency),
  FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
