SET NAMES utf8mb4;
-- Rows are valid by construction (the integration tests check), so skip per-row key checks.
SET SESSION foreign_key_checks = 0, /*!80000 cte_max_recursion_depth = 60000, */ /*M! max_recursive_iterations = 60000, */ rand_seed1 = 42, rand_seed2 = 4242;
USE tidewater;
CREATE TABLE seq (n INT PRIMARY KEY);
INSERT INTO seq WITH RECURSIVE s (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 50000) SELECT n FROM s;

INSERT INTO accounts (name, kind, country, credit_limit, is_active, parent_account_id, settings, created_at)
SELECT CONCAT(ELT(1 + (n * 7) % 12, 'Harbour','Northside','Copper','Juniper','Lantern','Foxglove','Meridian','Saltmarsh','Birch','Kestrel','Old Mill','Quayside'), ' ',
              ELT(1 + (n * 5) % 7, 'Coffee','Roasters','Espresso Bar','Provisions','Trading','Kitchen','Market'), IF(n > 84, CONCAT(' ', 1 + n DIV 84), '')),
       1 + FLOOR(RAND() * 4), ELT(1 + FLOOR(POW(RAND(), 1.6) * 10), 'US','GB','DE','FR','AU','CA','NL','SE','JP','IN'),
       ROUND(RAND() * 40000, -2), RAND() > 0.08, IF(n > 40 AND n % 6 = 0, 1 + n % 40, NULL),
       JSON_OBJECT('theme', ELT(1 + FLOOR(RAND() * 2), 'light', 'dark'), 'invoice', JSON_OBJECT('net_days', ELT(1 + FLOOR(RAND() * 3), 14, 30, 45))),
       NOW() - INTERVAL FLOOR(RAND() * 1400 * 86400) SECOND
FROM seq WHERE n <= 640 ORDER BY n;

INSERT INTO users (email, full_name, last_seen_at, created_at)
SELECT CONCAT(LOWER(f), '.', LOWER(l), n, '@example.com'), CONCAT(f, ' ', l),
       IF(RAND() > 0.12, NOW(3) - INTERVAL FLOOR(POW(RAND(), 3) * 400 * 86400) SECOND, NULL), NOW() - INTERVAL FLOOR(RAND() * 1300 * 86400) SECOND
FROM (SELECT n, ELT(1 + (n * 7 + n DIV 20) % 20, 'Amara','Bruno','Chidi','Dana','Elif','Farah','Goran','Hana','Ines','Jonas','Kavya','Leila','Mateo','Nadia','Omar','Priya','Quinn','Rosa','Soren','Tomas') f,
             ELT(1 + (n * 3 + n DIV 7) % 20, 'Abara','Bauer','Costa','Duarte','Eriksen','Fischer','Gupta','Haddad','Ito','Jensen','Kovac','Lindqvist','Moreau','Nkosi','Okafor','Petrov','Reyes','Silva','Tanaka','Weber') l
      FROM seq WHERE n <= 1800) s ORDER BY n;
INSERT INTO user_profiles
SELECT id, IF(RAND() > 0.35, CONCAT('+1 555 01', LPAD(FLOOR(RAND() * 100), 2, '0')), NULL), ELT(1 + FLOOR(POW(RAND(), 2) * 5), 'en','de','fr','es','ja'),
       RAND() > 0.6, 1 + FLOOR(RAND() * 7), IF(RAND() > 0.5, DATE '1960-01-01' + INTERVAL FLOOR(RAND() * 15000) DAY, NULL)
FROM users WHERE id % 5 > 0;
INSERT IGNORE INTO memberships SELECT 1 + FLOOR(RAND() * 640), u.id, 1 + FLOOR(POW(RAND(), 0.6) * 4), u.created_at + INTERVAL 2 HOUR FROM users u JOIN seq ON seq.n <= 2;

INSERT INTO regions (country, name, altitude_min, altitude_max) VALUES
 ('Ethiopia','Yirgacheffe',1700,2200),('Ethiopia','Guji',1800,2300),('Ethiopia','Sidama',1550,2200),('Kenya','Nyeri',1600,1950),('Kenya','Kirinyaga',1310,1900),
 ('Colombia','Huila',1200,2000),('Colombia','Nariño',1500,2300),('Colombia','Cauca',1700,2100),('Guatemala','Antigua',1500,1700),('Guatemala','Huehuetenango',1500,2000),
 ('Brazil','Cerrado Mineiro',800,1300),('Brazil','Sul de Minas',700,1350),('Costa Rica','Tarrazú',1200,1900),('Panama','Boquete',1200,2000),('Indonesia','Gayo',1100,1600),
 ('Rwanda','Nyamasheke',1500,2000),('Burundi','Kayanza',1700,2000),('Honduras','Marcala',1300,1700),('Peru','Cajamarca',1500,2050),('India','Chikmagalur',1000,1500);
INSERT INTO producers (region_id, name, certifications, partner_since)
SELECT 1 + (n * 3) % 20, CONCAT(ELT(1 + n % 6, 'Finca','Fazenda','Hacienda','Kebele','Cooperativa','Estate'), ' ', ELT(1 + (n * 3) % 10, 'La Esperanza','El Mirador','Santa Rosa','Aroma','Los Pinos','Buena Vista','San José','Monte Alto','Konga','Bella Luz'), IF(n > 30, CONCAT(' ', n), '')),
       CASE n % 4 WHEN 0 THEN JSON_ARRAY('organic') WHEN 1 THEN JSON_ARRAY('organic', 'fair_trade') WHEN 2 THEN JSON_ARRAY('rainforest_alliance') ELSE JSON_ARRAY() END, 2012 + n % 12
FROM seq WHERE n <= 60 ORDER BY n;
INSERT INTO lots (producer_id, code, process, cup_score, harvested_on, weight_kg, lab_report)
SELECT 1 + FLOOR(RAND() * 60), CONCAT('TW-', 2021 + n % 5, '-', LPAD(n, 4, '0')), 1 + FLOOR(POW(RAND(), 1.5) * 4), ROUND(82 + RAND() * 10, 2),
       DATE '2021-03-01' + INTERVAL FLOOR(RAND() * 1700) DAY, ROUND(60 + RAND() * 2400, 1),
       IF(RAND() > 0.25, JSON_OBJECT('moisture', ROUND(9.5 + RAND() * 2.5, 1), 'defects', FLOOR(RAND() * 6)), NULL)
FROM seq WHERE n <= 420 ORDER BY n;
INSERT INTO products (lot_id, sku, name, description, price, weight_g, is_published, created_at)
SELECT IF(RAND() > 0.06, 1 + FLOOR(RAND() * 420), NULL), CONCAT('CF-', LPAD(n, 5, '0')),
       CONCAT(ELT(1 + (n * 3) % 10, 'Morning Tide','Lighthouse','Driftwood','Low Water','Harbour Bell','Sea Glass','Night Ferry','Slack Tide','Pilot','Anchor'), ' ', ELT(1 + n % 5, 'Espresso','Filter','Single Origin','Decaf','Reserve')),
       IF(RAND() > 0.3, 'Roasted to order. Best between one and five weeks after roasting.', NULL), ROUND(9 + RAND() * 31, 2), ELT(1 + FLOOR(RAND() * 4), 250, 250, 500, 1000), RAND() > 0.1,
       NOW() - INTERVAL FLOOR(RAND() * 1100 * 86400) SECOND
FROM seq WHERE n <= 380 ORDER BY n;
INSERT INTO tags (label) VALUES ('espresso'),('filter'),('decaf'),('limited'),('bestseller'),('seasonal'),('staff pick'),('microlot'),('organic'),('gift');
INSERT IGNORE INTO product_tags SELECT p.id, 1 + FLOOR(RAND() * 10) FROM products p JOIN seq ON seq.n <= 3;

INSERT INTO addresses (account_id, line1, city, postcode, country, is_default)
SELECT a.id, CONCAT(1 + FLOOR(RAND() * 240), ' ', ELT(1 + FLOOR(RAND() * 6), 'Wharf Road','Mill Lane','Station Street','Harbour Way','Market Square','Union Street')),
       ELT(1 + FLOOR(RAND() * 10), 'Portland','Bristol','Hamburg','Lyon','Melbourne','Toronto','Rotterdam','Malmö','Osaka','Pune'), IF(RAND() > 0.05, LPAD(FLOOR(RAND() * 99999), 5, '0'), NULL), a.country, n = 1
FROM accounts a JOIN seq ON seq.n = 1 OR (seq.n = 2 AND a.id % 5 < 2);
INSERT INTO orders (account_id, placed_by, status, currency, notes, placed_at)
SELECT 1 + FLOOR(POW(RAND(), 1.7) * 640), IF(RAND() > 0.05, 1 + FLOOR(RAND() * 1800), NULL),
       CASE WHEN age < 0.01 THEN 'placed' WHEN age < 0.02 THEN 'paid' WHEN age < 0.035 THEN 'shipped' WHEN n % 20 = 0 THEN 'cancelled' ELSE 'delivered' END,
       ELT(1 + FLOOR(POW(RAND(), 1.8) * 3), 'USD', 'EUR', 'GBP'), IF(RAND() > 0.9, ELT(1 + FLOOR(RAND() * 4), 'Leave at the back door','Call on arrival','Gift wrap please','Deliver before 9am'), NULL),
       NOW() - INTERVAL FLOOR(age * 900 * 86400 + RAND() * 50000) SECOND
FROM (SELECT n, POW(1 - n / 16001, 1.35) AS age FROM seq WHERE n <= 16000) s ORDER BY n;
INSERT INTO order_items
SELECT o.id, seq.n, p.id, 1 + FLOOR(POW(RAND(), 2) * 24), p.price, IF(RAND() > 0.85, 10, 0)
FROM orders o JOIN seq ON seq.n <= 1 + o.id % 4 JOIN products p ON p.id = 1 + FLOOR(POW(((o.id * 7919 + seq.n * 104729) % 10007) / 10007, 1.5) * 380);
UPDATE orders o JOIN (SELECT order_id, SUM(quantity * unit_price * (1 - discount_pct / 100)) AS total FROM order_items GROUP BY 1) t ON t.order_id = o.id JOIN addresses a ON a.account_id = o.account_id AND a.is_default
SET o.total = t.total, o.ship_to_id = IF(o.id % 23 > 0, a.id, NULL);
INSERT INTO payments (order_id, method, amount, captured_at, failure_reason)
SELECT id, 1 + FLOOR(POW(RAND(), 1.4) * 3), total, IF(id % 33 > 0, placed_at + INTERVAL FLOOR(RAND() * 3 * 86400) SECOND, NULL), IF(id % 33 > 0, NULL, 'card_declined')
FROM orders WHERE status NOT IN ('draft', 'placed', 'cancelled') ORDER BY id;
INSERT IGNORE INTO reviews (product_id, user_id, rating, body, created_at)
SELECT 1 + FLOOR(RAND() * 380), 1 + FLOOR(RAND() * 1800), 1 + FLOOR(POW(RAND(), 0.45) * 5),
       IF(RAND() > 0.4, ELT(1 + FLOOR(RAND() * 5), 'Bright and clean, lovely as a pour-over.','A little dark for us, but the regulars like it.','Arrived fresh, dialled in quickly.','Our new house espresso.','Good coffee, slow delivery.'), NULL),
       NOW() - INTERVAL FLOOR(RAND() * 700 * 86400) SECOND
FROM seq WHERE n <= 2600;
INSERT INTO page_events
SELECT NOW(3) - INTERVAL FLOOR((1 - n / 50000) * 60 * 86400) SECOND, LEFT(SHA2(n DIV 6, 256), 16), ELT(1 + FLOOR(POW(RAND(), 1.4) * 8), '/','/shop','/shop/espresso','/shop/filter','/product','/cart','/checkout','/account'),
       ELT(1 + FLOOR(RAND() * 4), NULL, 'google', 'instagram', 'newsletter'), FLOOR(POW(RAND(), 3) * 90000), JSON_OBJECT('device', ELT(1 + FLOOR(POW(RAND(), 1.5) * 3), 'mobile', 'desktop', 'tablet'))
FROM seq;
INSERT INTO exchange_rates SELECT CURDATE() - INTERVAL n DAY, c, ROUND(b + SIN(n / 46) * 0.04 + RAND() * 0.01, 6) FROM seq JOIN (SELECT 'EUR' AS c, 1.08 AS b UNION ALL SELECT 'GBP', 1.27) r WHERE n <= 900;

INSERT INTO tidewater_logistics.warehouses (code, city, capacity_kg, location) VALUES
 ('PDX-1','Portland',42000,POINT(-122.67, 45.52)),('RTM-1','Rotterdam',68000,POINT(4.48, 51.92)),('BRS-1','Bristol',21000,POINT(-2.59, 51.45)),('MEL-1','Melbourne',18500,NULL);
INSERT INTO tidewater_logistics.stock_levels SELECT w.id, p.id, FLOOR(RAND() * 400), 20 + FLOOR(RAND() * 40), NOW() - INTERVAL FLOOR(RAND() * 20 * 86400) SECOND FROM tidewater_logistics.warehouses w JOIN products p ON (w.id + p.id) % 4 > 0;
INSERT INTO tidewater_logistics.carriers (name, tracking_url) VALUES ('Coastline Freight','https://track.example.com/c/'),('Parcel North','https://track.example.com/n/'),('Swift & Sons',NULL);
INSERT INTO tidewater_logistics.shipments (order_id, warehouse_id, carrier_id, status, tracking_code, shipped_at, delivered_at)
SELECT id, 1 + FLOOR(RAND() * 4), 1 + FLOOR(RAND() * 3), IF(status = 'shipped', ELT(1 + id % 3, 'packed', 'in_transit', 'customs'), IF(id % 66 = 0, 'returned', 'delivered')), UPPER(SUBSTR(LEFT(SHA2(id, 256), 32), 1, 12)),
       placed_at + INTERVAL 1 DAY, IF(status = 'delivered', placed_at + INTERVAL FLOOR(2 * 86400 + RAND() * 9 * 86400) SECOND, NULL)
FROM orders WHERE status IN ('shipped', 'delivered') ORDER BY id;
INSERT INTO tidewater_logistics.shipment_events (shipment_id, status, location, occurred_at)
SELECT s.id, e.status, ELT(s.warehouse_id, 'Portland', 'Rotterdam', 'Bristol', 'Melbourne'), s.shipped_at + INTERVAL e.lag_hours HOUR
FROM tidewater_logistics.shipments s JOIN (SELECT 'packed' AS status, 0 AS lag_hours UNION ALL SELECT 'in_transit', 7) e;
DROP TABLE seq;

CREATE VIEW daily_revenue AS SELECT DATE(o.placed_at) AS day, COUNT(*) AS orders, SUM(o.total) AS revenue FROM orders o WHERE o.status <> 'cancelled' GROUP BY 1;
CREATE VIEW product_performance AS
  SELECT p.id AS product_id, p.name, r.country AS origin, SUM(i.quantity) AS units, SUM(i.quantity * i.unit_price) AS revenue
  FROM products p JOIN order_items i ON i.product_id = p.id LEFT JOIN lots l ON l.id = p.lot_id LEFT JOIN producers pr ON pr.id = l.producer_id LEFT JOIN regions r ON r.id = pr.region_id GROUP BY 1, 2, 3;
CREATE VIEW tidewater_logistics.low_stock AS
  SELECT w.code AS warehouse, p.sku, p.name, s.on_hand, s.reorder_at FROM tidewater_logistics.stock_levels s JOIN tidewater_logistics.warehouses w ON w.id = s.warehouse_id JOIN tidewater.products p ON p.id = s.product_id WHERE s.on_hand < s.reorder_at;
