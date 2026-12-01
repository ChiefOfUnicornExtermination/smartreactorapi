-- Run only against the intended database after installing the product dimensions
-- schema (LOCAL_DEVELOPMENT_SCHEMA.sql or PRODUCT_DIMENSIONS_MIGRATION.sql).
-- This file is a manual seed script; the API does not run it automatically.
-- For existing product rows, use UPDATE_PRODUCT_TRANSLATIONS.sql instead.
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
VALUES (1, 'en', 'Penlight Waver', 'Waves a penlight in response to viewers'' reactions. Choose any color to create effects that fit the scene. Uses three AA batteries and requires a Wi-Fi connection.'),
       (1, 'es', 'Penlight Waver', 'Mueve una barra luminosa en respuesta a las reacciones de los espectadores. Elige el color que quieras para crear efectos adecuados a cada escena. Funciona con tres pilas AA y requiere conexión Wi-Fi.'),
       (1, 'fr', 'Penlight Waver', 'Agite un bâton lumineux en fonction des réactions des spectateurs. Choisissez librement la couleur pour créer des effets adaptés à chaque scène. Fonctionne avec trois piles AA et nécessite une connexion Wi-Fi.'),
       (1, 'de', 'Penlight Waver', 'Schwenkt einen Leuchtstab passend zu den Reaktionen des Publikums. Die Farbe lässt sich frei wählen, um passende Effekte für jede Szene zu erzeugen. Benötigt drei AA-Batterien und eine WLAN-Verbindung.'),
       (1, 'ja', 'ペンライトウェーバー', '視聴者のリアクションに合わせてペンライトを振ります。自由に色を指定し、シーンに合わせた演出ができます。単三乾電池３本使用、使用にはWiFi接続環境が必要です。'),
       (1, 'ko', '펜라이트 웨이버', '시청자의 반응에 맞춰 펜라이트를 흔듭니다. 원하는 색상을 자유롭게 지정해 장면에 어울리는 연출을 할 수 있습니다. AA 건전지 3개를 사용하며 Wi-Fi 연결이 필요합니다.'),
       (1, 'zh-TW', '螢光棒揮舞器', '根據觀眾的反應揮動螢光棒。可自由指定顏色，營造符合不同場景的效果。使用 3 顆 AA 電池，並須連接 Wi-Fi。'),
       (2, 'en', 'Cracker Popper', 'Sets off a commercially available party popper (confetti) in response to events during a livestream. The popper is sold separately. Compatible with hand-twist party poppers with a 5 cm diameter. Requires a Wi-Fi connection.'),
       (2, 'es', 'Lanzador de confeti', 'Dispara un cañón de confeti comercial en respuesta a los eventos durante una transmisión en directo. Se vende por separado. Compatible con cañones de confeti de giro manual de 5 cm de diámetro. Requiere conexión Wi-Fi.'),
       (2, 'fr', 'Lanceur de confettis', 'Déclenche un canon à confettis du commerce lors des événements du direct. Le canon est vendu séparément. Compatible avec les modèles à déclenchement par torsion manuelle de 5 cm de diamètre. Une connexion Wi-Fi est nécessaire.'),
       (2, 'de', 'Konfettikanone', 'Löst passend zu Ereignissen im Livestream handelsübliche Konfettikanonen aus (nicht im Lieferumfang enthalten). Kompatibel mit handgedrehten Konfettikanonen mit 5 cm Durchmesser. Eine WLAN-Verbindung ist erforderlich.'),
       (2, 'ja', 'クラッカーポッパー', '配信で起こったイベントに合わせ市販のクラッカー（コンフェッティ）を鳴らします（別売り）。手でひねるタイプの５㎝径クラッカー製品に対応しています。使用にはWiFi接続環境が必要です。'),
       (2, 'ko', '크래커 포퍼', '라이브 방송 중 발생하는 이벤트에 맞춰 시중에서 판매하는 파티 폭죽(색종이 조각)을 터뜨립니다. 파티 폭죽은 별도 판매입니다. 손으로 비틀어 작동하는 지름 5cm 제품과 호환됩니다. Wi-Fi 연결이 필요합니다.'),
       (2, 'zh-TW', '彩紙拉炮發射器', '可配合直播中的事件，啟動市售拉炮（彩紙）（拉炮需另購）。適用於手動旋轉式、直徑 5 公分的拉炮。使用時需要連接 Wi-Fi。');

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
