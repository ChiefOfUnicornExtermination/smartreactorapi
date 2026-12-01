-- Run only against the intended database after installing the product dimensions
-- schema (LOCAL_DEVELOPMENT_SCHEMA.sql or PRODUCT_DIMENSIONS_MIGRATION.sql).
-- Back up production first and verify that IDs 1 and 2 are the intended products.
--
-- This replaces products 1 and 2 and cascades deletion to ALL their existing
-- translations, images, and prices. Orders referencing them prevent deletion.
-- Other products are untouched. The US currency mapping is set to USD.
-- The API uses the dimension tables; legacy product columns are not populated.
--
-- Run as a single script in a client that stops on the first SQL error (do not
-- use the MariaDB client's --force option). On error, ROLLBACK before retrying;
-- never continue to COMMIT after an error.
-- Save and send this file as UTF-8 so non-English text is preserved.

SET NAMES utf8mb4;

START TRANSACTION;

DELETE FROM products WHERE id IN (1, 2);

INSERT INTO products (id, is_new, featured_order, stock_quantity)
VALUES (1, 1, 0, 10),
       (2, 1, 0, 10);

INSERT INTO product_translations (product_id, language, name, description)
VALUES (1, 'en', 'Penlight Waver', 'This is Penlight Waver'),
       (1, 'es', 'Penlight Waver', 'Este es Penlight Waver'),
       (1, 'fr', 'Penlight Waver', 'Voici Penlight Waver'),
       (1, 'de', 'Penlight Waver', 'Dies ist Penlight Waver'),
       (1, 'ja', 'ペンライトウェーバー', 'これはペンライトウェーバーです'),
       (1, 'ko', '펜라이트 웨이버', '이것은 펜라이트 웨이버입니다'),
       (1, 'zh-TW', '螢光棒揮舞器', '這是螢光棒揮舞器'),
       (2, 'en', 'Cracker Popper', 'Popping a cracker (confetti)'),
       (2, 'es', 'Lanzador de confeti', 'Lanzamiento de confeti'),
       (2, 'fr', 'Lanceur de confettis', 'Lancement de confettis'),
       (2, 'de', 'Konfettikanone', 'Konfetti abschießen'),
       (2, 'ja', 'クラッカーポッパー', 'クラッカーを鳴らす（紙吹雪）'),
       (2, 'ko', '크래커 포퍼', '크래커 터뜨리기 (색종이 조각)'),
       (2, 'zh-TW', '彩紙拉炮發射器', '施放拉炮（彩紙）');

INSERT INTO product_images (product_id, image_url, sort_order)
VALUES (1, '/images/penlightwaver1.png', 0),
       (2, '/images/crackerpopper1.png', 0);

INSERT INTO store_countries (country_code, currency)
VALUES ('US', 'USD')
ON DUPLICATE KEY UPDATE currency = VALUES(currency);

INSERT INTO product_currency_prices (product_id, currency, amount_minor)
VALUES (1, 'USD', 3500),
       (2, 'USD', 2500);

INSERT INTO product_country_prices (product_id, country_code, currency, amount_minor)
VALUES (1, 'US', 'USD', 3500),
       (2, 'US', 'USD', 2500);

COMMIT;
