-- Quantity on hand (QOH) for every product. Safe to re-run (MariaDB 10.2+).
-- Back up first. The API treats stock_quantity < 1 as "unavailable".
--
-- NOTE: this does NOT know your real counts. Existing NULLs become 0 (unavailable)
-- and existing values are kept. After running, set the true quantities (below).

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS stock_quantity INT NOT NULL DEFAULT 0;

UPDATE products SET stock_quantity = 0 WHERE stock_quantity IS NULL OR stock_quantity < 0;

ALTER TABLE products
  MODIFY stock_quantity INT NOT NULL DEFAULT 0;

-- Prevent negative stock (ignored if the constraint already exists).
ALTER TABLE products
  DROP CONSTRAINT IF EXISTS chk_products_stock_nonneg;
ALTER TABLE products
  ADD CONSTRAINT chk_products_stock_nonneg CHECK (stock_quantity >= 0);

-- ---------------------------------------------------------------------------
-- SET THE REAL COUNTS (edit and run by hand; e.g. ~1000 on hand per product):
--
--   UPDATE products SET stock_quantity = 1000 WHERE id IN (1, 2);
--   -- or per product:
--   UPDATE products SET stock_quantity = 1000 WHERE id = 1;
--   UPDATE products SET stock_quantity = 950  WHERE id = 2;
--
-- Verify:
--   SELECT id, stock_quantity FROM products ORDER BY id;
--
-- Cross-check what has been sold (paid orders already decremented stock):
--   SELECT product_id, SUM(quantity) AS sold FROM orders
--   WHERE status <> 'cancelled' GROUP BY product_id;
-- ---------------------------------------------------------------------------
