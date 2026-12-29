-- rand(), elt(), ago() and hash() are added by build.mjs. The same seed gives the same rows every time.
CREATE TEMP TABLE seq (n INTEGER PRIMARY KEY);
INSERT INTO seq WITH RECURSIVE s (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 50000) SELECT n FROM s;

INSERT INTO accounts (name, kind, country, credit_limit, is_active, parent_account_id, settings, created_at, updated_at)
SELECT elt(1 + (n * 7) % 12, 'Harbour','Northside','Copper','Juniper','Lantern','Foxglove','Meridian','Saltmarsh','Birch','Kestrel','Old Mill','Quayside') || ' ' ||
       elt(1 + (n * 5) % 7, 'Coffee','Roasters','Espresso Bar','Provisions','Trading','Kitchen','Market') || iif(n > 84, ' ' || (1 + n / 84), ''),
       elt(1 + rand() * 4, 'cafe', 'roaster', 'retailer', 'distributor'), elt(1 + pow(rand(), 1.6) * 10, 'US','GB','DE','FR','AU','CA','NL','SE','JP','IN'),
       round(rand() * 400) * 100, rand() > 0.08, iif(n > 40 AND n % 6 = 0, 1 + n % 40, NULL),
       json_object('theme', elt(1 + rand() * 2, 'light', 'dark'), 'invoice', json_object('net_days', elt(1 + rand() * 3, 14, 30, 45))),
       ago(500 + rand() * 900), ago(rand() * 400)
FROM seq WHERE n <= 640 ORDER BY n;

INSERT INTO users (email, full_name, last_seen_at, created_at)
SELECT lower(f) || '.' || lower(l) || n || '@example.com', f || ' ' || l,
       iif(rand() > 0.12, unixepoch(ago(pow(rand(), 3) * 400)), NULL), ago(rand() * 1300)
FROM (SELECT n, elt(1 + (n * 7 + n / 20) % 20, 'Amara','Bruno','Chidi','Dana','Elif','Farah','Goran','Hana','Ines','Jonas','Kavya','Leila','Mateo','Nadia','Omar','Priya','Quinn','Rosa','Soren','Tomas') f,
             elt(1 + (n * 3 + n / 7) % 20, 'Abara','Bauer','Costa','Duarte','Eriksen','Fischer','Gupta','Haddad','Ito','Jensen','Kovac','Lindqvist','Moreau','Nkosi','Okafor','Petrov','Reyes','Silva','Tanaka','Weber') l
      FROM seq WHERE n <= 1800) ORDER BY n;
INSERT INTO user_profiles
SELECT id, iif(rand() > 0.35, printf('+1 555 01%02d', rand() * 100), NULL), elt(1 + pow(rand(), 2) * 5, 'en','de','fr','es','ja'),
       rand() > 0.6, iif(rand() > 0.5, date('1960-01-01', CAST(rand() * 15000 AS INTEGER) || ' days'), NULL)
FROM users WHERE id % 5 > 0;
INSERT OR IGNORE INTO memberships
SELECT 1 + CAST(rand() * 640 AS INTEGER), u.id, elt(1 + pow(rand(), 0.6) * 4, 'owner', 'admin', 'buyer', 'viewer'), datetime(u.created_at, '2 hours') FROM users u JOIN seq ON seq.n <= 2;

INSERT INTO regions (country, name, altitude_min, altitude_max) VALUES
 ('Ethiopia','Yirgacheffe',1700,2200),('Ethiopia','Guji',1800,2300),('Ethiopia','Sidama',1550,2200),('Kenya','Nyeri',1600,1950),('Kenya','Kirinyaga',1310,1900),
 ('Colombia','Huila',1200,2000),('Colombia','Nariño',1500,2300),('Colombia','Cauca',1700,2100),('Guatemala','Antigua',1500,1700),('Guatemala','Huehuetenango',1500,2000),
 ('Brazil','Cerrado Mineiro',800,1300),('Brazil','Sul de Minas',700,1350),('Costa Rica','Tarrazú',1200,1900),('Panama','Boquete',1200,2000),('Indonesia','Gayo',1100,1600),
 ('Rwanda','Nyamasheke',1500,2000),('Burundi','Kayanza',1700,2000),('Honduras','Marcala',1300,1700),('Peru','Cajamarca',1500,2050),('India','Chikmagalur',1000,1500);
INSERT INTO producers (region_id, name, certifications, partner_since)
SELECT 1 + (n * 3) % 20, elt(1 + n % 6, 'Finca','Fazenda','Hacienda','Kebele','Cooperativa','Estate') || ' ' || elt(1 + (n * 3) % 10, 'La Esperanza','El Mirador','Santa Rosa','Aroma','Los Pinos','Buena Vista','San José','Monte Alto','Konga','Bella Luz') || iif(n > 30, ' ' || n, ''),
       elt(1 + n % 4, '["organic"]', '["organic","fair_trade"]', '["rainforest_alliance"]', '[]'), 2012 + n % 12
FROM seq WHERE n <= 60 ORDER BY n;
INSERT INTO lots (producer_id, code, process, cup_score, harvested_on, weight_kg, lab_report)
SELECT 1 + CAST(rand() * 60 AS INTEGER), printf('TW-%d-%04d', 2021 + n % 5, n), elt(1 + pow(rand(), 1.5) * 4, 'washed', 'natural', 'honey', 'anaerobic'), round(82 + rand() * 10, 2),
       date('2021-03-01', CAST(rand() * 1700 AS INTEGER) || ' days'), round(60 + rand() * 2400, 1),
       iif(rand() > 0.25, json_object('moisture', round(9.5 + rand() * 2.5, 1), 'defects', CAST(rand() * 6 AS INTEGER)), NULL)
FROM seq WHERE n <= 420 ORDER BY n;
INSERT INTO products (lot_id, sku, name, description, price, weight_g, is_published, created_at)
SELECT iif(rand() > 0.06, 1 + CAST(rand() * 420 AS INTEGER), NULL), printf('CF-%05d', n),
       elt(1 + (n * 3) % 10, 'Morning Tide','Lighthouse','Driftwood','Low Water','Harbour Bell','Sea Glass','Night Ferry','Slack Tide','Pilot','Anchor') || ' ' || elt(1 + n % 5, 'Espresso','Filter','Single Origin','Decaf','Reserve'),
       iif(rand() > 0.3, 'Roasted to order. Best between one and five weeks after roasting.', NULL), round(9 + rand() * 31, 2), elt(1 + rand() * 4, 250, 250, 500, 1000), rand() > 0.1, ago(rand() * 1100)
FROM seq WHERE n <= 380 ORDER BY n;
INSERT INTO products_search (products_search) VALUES ('rebuild');
INSERT INTO tags (label) VALUES ('espresso'),('filter'),('decaf'),('limited'),('bestseller'),('seasonal'),('staff pick'),('microlot'),('organic'),('gift');
INSERT OR IGNORE INTO product_tags SELECT p.id, 1 + CAST(rand() * 10 AS INTEGER) FROM products p JOIN seq ON seq.n <= 3;

INSERT INTO addresses (account_id, line1, city, postcode, country, is_default)
SELECT a.id, (1 + CAST(rand() * 240 AS INTEGER)) || ' ' || elt(1 + rand() * 6, 'Wharf Road','Mill Lane','Station Street','Harbour Way','Market Square','Union Street'),
       elt(1 + rand() * 10, 'Portland','Bristol','Hamburg','Lyon','Melbourne','Toronto','Rotterdam','Malmö','Osaka','Pune'), iif(rand() > 0.05, printf('%05d', rand() * 99999), NULL), a.country, n = 1
FROM accounts a JOIN seq ON seq.n = 1 OR (seq.n = 2 AND a.id % 5 < 2) WHERE seq.n <= 2;
INSERT INTO orders (account_id, placed_by, status, currency, notes, placed_at)
SELECT 1 + CAST(pow(rand(), 1.7) * 640 AS INTEGER), iif(rand() > 0.05, 1 + CAST(rand() * 1800 AS INTEGER), NULL),
       CASE WHEN age < 0.01 THEN 'placed' WHEN age < 0.02 THEN 'paid' WHEN age < 0.035 THEN 'shipped' WHEN n % 20 = 0 THEN 'cancelled' ELSE 'delivered' END,
       elt(1 + pow(rand(), 1.8) * 3, 'USD', 'EUR', 'GBP'), iif(rand() > 0.9, elt(1 + rand() * 4, 'Leave at the back door','Call on arrival','Gift wrap please','Deliver before 9am'), NULL),
       ago(age * 900 + rand() * 0.6)
FROM (SELECT n, pow(1 - n / 16001.0, 1.35) AS age FROM seq WHERE n <= 16000) ORDER BY n;
INSERT INTO order_items
SELECT o.id, seq.n, p.id, 1 + CAST(pow(rand(), 2) * 24 AS INTEGER), p.price, iif(rand() > 0.85, 10, 0)
FROM orders o JOIN seq ON seq.n <= 1 + o.id % 4 JOIN products p ON p.id = 1 + CAST(pow(((o.id * 7919 + seq.n * 104729) % 10007) / 10007.0, 1.5) * 380 AS INTEGER) WHERE seq.n <= 4;
UPDATE orders SET
  total = (SELECT round(sum(quantity * unit_price * (1 - discount_pct / 100.0)), 2) FROM order_items WHERE order_id = orders.id),
  ship_to_id = iif(id % 23 > 0, (SELECT a.id FROM addresses a WHERE a.account_id = orders.account_id AND a.is_default), NULL);
INSERT INTO payments (order_id, method, amount, captured_at, failure_reason)
SELECT id, elt(1 + pow(rand(), 1.4) * 3, 'card', 'bank_transfer', 'credit_terms'), total, iif(id % 33 > 0, datetime(placed_at, CAST(rand() * 3 * 86400 AS INTEGER) || ' seconds'), NULL), iif(id % 33 > 0, NULL, 'card_declined')
FROM orders WHERE status NOT IN ('draft', 'placed', 'cancelled') ORDER BY id;
INSERT OR IGNORE INTO reviews (product_id, user_id, rating, body, created_at)
SELECT 1 + CAST(rand() * 380 AS INTEGER), 1 + CAST(rand() * 1800 AS INTEGER), 1 + CAST(pow(rand(), 0.45) * 5 AS INTEGER),
       iif(rand() > 0.4, elt(1 + rand() * 5, 'Bright and clean, lovely as a pour-over.','A little dark for us, but the regulars like it.','Arrived fresh, dialled in quickly.','Our new house espresso.','Good coffee, slow delivery.'), NULL), ago(rand() * 700)
FROM seq WHERE n <= 2600;
INSERT INTO page_events
SELECT unixepoch(ago((1 - n / 50000.0) * 60)) * 1000 + CAST(rand() * 1000 AS INTEGER), substr(hash(n / 6), 1, 16), elt(1 + pow(rand(), 1.4) * 8, '/','/shop','/shop/espresso','/shop/filter','/product','/cart','/checkout','/account'),
       elt(1 + rand() * 4, NULL, 'google', 'instagram', 'newsletter'), CAST(pow(rand(), 3) * 90000 AS INTEGER), json_object('device', elt(1 + pow(rand(), 1.5) * 3, 'mobile', 'desktop', 'tablet'))
FROM seq;
INSERT INTO exchange_rates SELECT date('now', -n || ' days'), c, round(b + sin(n / 46.0) * 0.04 + rand() * 0.01, 6) FROM seq JOIN (SELECT 'EUR' AS c, 1.08 AS b UNION ALL SELECT 'GBP', 1.27) WHERE n <= 900;

INSERT INTO warehouses (code, city, capacity_kg, latitude, longitude) VALUES
 ('PDX-1','Portland',42000,45.52,-122.67),('RTM-1','Rotterdam',68000,51.92,4.48),('BRS-1','Bristol',21000,51.45,-2.59),('MEL-1','Melbourne',18500,NULL,NULL);
INSERT INTO stock_levels SELECT w.id, p.id, CAST(rand() * 400 AS INTEGER), 20 + CAST(rand() * 40 AS INTEGER), ago(rand() * 20) FROM warehouses w JOIN products p ON (w.id + p.id) % 4 > 0;
INSERT INTO carriers (name, tracking_url, logo) VALUES ('Coastline Freight','https://track.example.com/c/',x'89504e470d0a1a0a'),('Parcel North','https://track.example.com/n/',NULL),('Swift & Sons',NULL,NULL);
INSERT INTO shipments (order_id, warehouse_id, carrier_id, status, tracking_code, shipped_at, delivered_at)
SELECT id, 1 + CAST(rand() * 4 AS INTEGER), 1 + CAST(rand() * 3 AS INTEGER), iif(status = 'shipped', elt(1 + id % 3, 'packed', 'in_transit', 'customs'), iif(id % 66 = 0, 'returned', 'delivered')), upper(substr(hash(id), 1, 12)),
       datetime(placed_at, '1 day'), iif(status = 'delivered', datetime(placed_at, CAST(2 * 86400 + rand() * 9 * 86400 AS INTEGER) || ' seconds'), NULL)
FROM orders WHERE status IN ('shipped', 'delivered') ORDER BY id;
INSERT INTO shipment_events (shipment_id, status, location, occurred_at)
SELECT s.id, e.status, elt(s.warehouse_id, 'Portland', 'Rotterdam', 'Bristol', 'Melbourne'), datetime(s.shipped_at, e.lag_hours || ' hours')
FROM shipments s JOIN (SELECT 'packed' AS status, 0 AS lag_hours UNION ALL SELECT 'in_transit', 7) e;
DROP TABLE seq;
ANALYZE;
