-- Rows are valid by construction (tests/sample.test.ts checks), so skip per-row FK triggers.
SET session_replication_role = replica;
SET synchronous_commit = off;
SELECT setseed(0.42);

INSERT INTO identity.accounts (name, kind, country, credit_limit, is_active, settings, created_at)
SELECT (ARRAY['Harbour','Northside','Copper','Juniper','Lantern','Foxglove','Meridian','Saltmarsh','Birch','Kestrel','Old Mill','Quayside'])[1 + (i * 7) % 12]
         || ' ' || (ARRAY['Coffee','Roasters','Espresso Bar','Provisions','Trading','Kitchen','Market'])[1 + (i * 5) % 7]
         || CASE WHEN i > 84 THEN ' ' || (1 + i / 84) ELSE '' END,
       (enum_range(NULL::identity.account_kind))[1 + floor(random() * 4)::int],
       (ARRAY['US','GB','DE','FR','AU','CA','NL','SE','JP','IN'])[1 + floor(power(random(), 1.6) * 10)::int],
       round((random() * 40000)::numeric, -2), random() > 0.08,
       jsonb_build_object('invoice', jsonb_build_object('email', random() > 0.3, 'net_days', (ARRAY[14,30,45])[1 + floor(random()*3)::int]), 'theme', (ARRAY['light','dark'])[1 + floor(random()*2)::int]),
       now() - random() * interval '1400 days'
FROM generate_series(1, 640) i;
UPDATE identity.accounts SET parent_account_id = 1 + id % 40 WHERE id > 40 AND id % 6 = 0;

INSERT INTO identity.users (id, email, full_name, last_seen_at, created_at)
SELECT md5('user' || i)::uuid, lower(f) || '.' || lower(l) || i || '@example.com', f || ' ' || l,
       CASE WHEN random() > 0.12 THEN now() - power(random(), 3) * interval '400 days' END, now() - random() * interval '1300 days'
FROM (SELECT i, (ARRAY['Amara','Bruno','Chidi','Dana','Elif','Farah','Goran','Hana','Ines','Jonas','Kavya','Leila','Mateo','Nadia','Omar','Priya','Quinn','Rosa','Soren','Tomas'])[1 + floor(random()*20)::int] f,
             (ARRAY['Abara','Bauer','Costa','Duarte','Eriksen','Fischer','Gupta','Haddad','Ito','Jensen','Kovac','Lindqvist','Moreau','Nkosi','Okafor','Petrov','Reyes','Silva','Tanaka','Weber'])[1 + floor(random()*20)::int] l
      FROM generate_series(1, 1800) i) s;
INSERT INTO identity.user_profiles
SELECT id, CASE WHEN random() > 0.35 THEN '+1 555 01' || lpad(floor(random()*100)::text, 2, '0') END, (ARRAY['en','de','fr','es','ja'])[1 + floor(power(random(),2)*5)::int],
       random() > 0.6, CASE WHEN random() > 0.5 THEN date '1960-01-01' + floor(random()*15000)::int END
FROM identity.users WHERE random() > 0.2;
INSERT INTO identity.memberships
SELECT 1 + floor(random()*640)::int, id, (enum_range(NULL::identity.member_role))[1 + floor(power(random(),0.6)*4)::int], created_at + interval '2 hours'
FROM identity.users CROSS JOIN generate_series(1, 2) ON CONFLICT DO NOTHING;

INSERT INTO catalog.regions (country, name, altitude_m) VALUES
 ('Ethiopia','Yirgacheffe','[1700,2200)'),('Ethiopia','Guji','[1800,2300)'),('Ethiopia','Sidama','[1550,2200)'),('Kenya','Nyeri','[1600,1950)'),('Kenya','Kirinyaga','[1310,1900)'),
 ('Colombia','Huila','[1200,2000)'),('Colombia','Nariño','[1500,2300)'),('Colombia','Cauca','[1700,2100)'),('Guatemala','Antigua','[1500,1700)'),('Guatemala','Huehuetenango','[1500,2000)'),
 ('Brazil','Cerrado Mineiro','[800,1300)'),('Brazil','Sul de Minas','[700,1350)'),('Costa Rica','Tarrazú','[1200,1900)'),('Panama','Boquete','[1200,2000)'),('Indonesia','Gayo','[1100,1600)'),
 ('Rwanda','Nyamasheke','[1500,2000)'),('Burundi','Kayanza','[1700,2000)'),('Honduras','Marcala','[1300,1700)'),('Peru','Cajamarca','[1500,2050)'),('India','Chikmagalur','[1000,1500)');
INSERT INTO catalog.producers (region_id, name, certifications, partner_since)
SELECT 1 + (i * 3) % 20, (ARRAY['Finca','Fazenda','Hacienda','Kebele','Cooperativa','Estate'])[1 + i % 6] || ' ' || (ARRAY['La Esperanza','El Mirador','Santa Rosa','Aroma','Los Pinos','Buena Vista','San José','Monte Alto','Konga','Bella Luz'])[1 + (i * 3) % 10] || CASE WHEN i > 30 THEN ' ' || i ELSE '' END,
       CASE i % 4 WHEN 0 THEN ARRAY['organic'] WHEN 1 THEN ARRAY['organic','fair_trade'] WHEN 2 THEN ARRAY['rainforest_alliance'] ELSE '{}' END, date '2012-01-01' + floor(random()*4300)::int
FROM generate_series(1, 60) i;
INSERT INTO catalog.lots (producer_id, code, process, cup_score, harvested_on, weight_kg, tasting_notes, lab_report)
SELECT 1 + floor(random()*60)::int, 'TW-' || (2021 + i % 5) || '-' || lpad(i::text, 4, '0'), (enum_range(NULL::catalog.process))[1 + floor(power(random(),1.5)*4)::int],
       round((82 + random()*10)::numeric, 2), date '2021-03-01' + floor(random()*1700)::int, round((60 + random()*2400)::numeric, 1),
       ARRAY[(ARRAY['jasmine','blackcurrant','cocoa','brown sugar','orange zest'])[1 + floor(random()*5)::int], (ARRAY['bergamot','red apple','hazelnut','honey','plum'])[1 + floor(random()*5)::int]],
       CASE WHEN random() > 0.25 THEN jsonb_build_object('moisture', round((9.5 + random()*2.5)::numeric, 1), 'defects', floor(random()*6)::int, 'density_g_l', 640 + floor(random()*120)::int, 'screen', jsonb_build_object('16+', round((random()*60+30)::numeric,1), '14-15', round((random()*20)::numeric,1))) END
FROM generate_series(1, 420) i;
INSERT INTO catalog.products (lot_id, sku, name, description, price, weight_g, is_published, created_at)
SELECT CASE WHEN random() > 0.06 THEN 1 + floor(random()*420)::int END, 'CF-' || lpad(i::text, 5, '0'),
       (ARRAY['Morning Tide','Lighthouse','Driftwood','Low Water','Harbour Bell','Sea Glass','Night Ferry','Slack Tide','Pilot','Anchor'])[1 + (i * 3) % 10] || ' ' || (ARRAY['Espresso','Filter','Single Origin','Decaf','Reserve'])[1 + i % 5],
       CASE WHEN random() > 0.3 THEN 'Roasted to order. Best between one and five weeks after roasting.' END,
       round((9 + random()*31)::numeric, 2), (ARRAY[250,250,500,1000])[1 + floor(random()*4)::int], random() > 0.1, now() - random() * interval '1100 days'
FROM generate_series(1, 380) i;
INSERT INTO catalog.tags (label) VALUES ('espresso'),('filter'),('decaf'),('limited'),('bestseller'),('seasonal'),('staff pick'),('microlot'),('organic'),('gift');
INSERT INTO catalog.product_tags SELECT p.id, 1 + floor(random()*10)::int FROM catalog.products p CROSS JOIN generate_series(1, 3) ON CONFLICT DO NOTHING;

INSERT INTO sales.addresses (account_id, line1, city, postcode, country, is_default)
SELECT a.id, (1 + floor(random()*240))::int || ' ' || (ARRAY['Wharf Road','Mill Lane','Station Street','Harbour Way','Market Square','Union Street'])[1 + floor(random()*6)::int],
       (ARRAY['Portland','Bristol','Hamburg','Lyon','Melbourne','Toronto','Rotterdam','Malmö','Osaka','Pune'])[1 + floor(random()*10)::int], CASE WHEN random() > 0.05 THEN lpad(floor(random()*99999)::text, 5, '0') END, a.country, n = 1
FROM identity.accounts a CROSS JOIN generate_series(1, 2) n WHERE n = 1 OR a.id % 5 < 2;
INSERT INTO sales.orders (account_id, placed_by, ship_to_id, status, currency, notes, placed_at)
SELECT 1 + floor(power(random(), 1.7) * 640)::int, CASE WHEN random() > 0.05 THEN md5('user' || (1 + floor(random()*1800)::int))::uuid END, NULL,
       CASE WHEN age < 0.01 THEN 'placed' WHEN age < 0.02 THEN 'paid' WHEN age < 0.035 THEN 'shipped' WHEN random() < 0.05 THEN 'cancelled' ELSE 'delivered' END::sales.order_status,
       (ARRAY['USD','EUR','GBP'])[1 + floor(power(random(),1.8)*3)::int],
       CASE WHEN random() > 0.9 THEN (ARRAY['Leave at the back door','Call on arrival','Gift wrap please','Deliver before 9am'])[1 + floor(random()*4)::int] END,
       now() - age * interval '900 days' - random() * interval '14 hours'
FROM (SELECT power(random(), 1.35) AS age FROM generate_series(1, 16000) ORDER BY 1 DESC) s;
INSERT INTO sales.order_items
SELECT o.id, n, p.id, q, p.price, d FROM (
  SELECT o.id, n, 1 + floor(power(random(), 1.5) * 380)::int AS pid, 1 + floor(power(random(), 2) * 24)::int AS q, CASE WHEN random() > 0.85 THEN 10 ELSE 0 END AS d
  FROM sales.orders o CROSS JOIN LATERAL generate_series(1, 1 + (o.id % 4)::int) n) x JOIN catalog.products p ON p.id = x.pid JOIN sales.orders o ON o.id = x.id;
UPDATE sales.orders o SET total = t.total, ship_to_id = CASE WHEN o.id % 23 > 0 THEN a.id END
FROM (SELECT order_id, sum(quantity * unit_price * (1 - discount_pct / 100)) AS total FROM sales.order_items GROUP BY 1) t, sales.addresses a
WHERE t.order_id = o.id AND a.account_id = o.account_id AND a.is_default;
INSERT INTO sales.payments (order_id, method, amount, captured_at, failure_reason)
SELECT id, (enum_range(NULL::sales.payment_method))[1 + floor(power(random(),1.4)*3)::int], total, CASE WHEN r > 0.03 THEN placed_at + random() * interval '3 days' END, CASE WHEN r <= 0.03 THEN 'card_declined' END
FROM (SELECT *, random() r FROM sales.orders WHERE status NOT IN ('draft','placed','cancelled')) o;
INSERT INTO sales.reviews (product_id, user_id, rating, body, created_at)
SELECT 1 + floor(random()*380)::int, md5('user' || (1 + floor(random()*1800)::int))::uuid, 1 + floor(power(random(), 0.45) * 5)::int,
       CASE WHEN random() > 0.4 THEN (ARRAY['Bright and clean, lovely as a pour-over.','A little dark for us, but the regulars like it.','Arrived fresh, dialled in quickly.','Our new house espresso.','Good coffee, slow delivery.'])[1 + floor(random()*5)::int] END, now() - random() * interval '700 days'
FROM generate_series(1, 2600) ON CONFLICT DO NOTHING;

INSERT INTO logistics.warehouses (code, city, capacity_kg) VALUES ('PDX-1','Portland',42000),('RTM-1','Rotterdam',68000),('BRS-1','Bristol',21000),('MEL-1','Melbourne',18500);
INSERT INTO logistics.stock_levels SELECT w.id, p.id, floor(random()*400)::int, 20 + floor(random()*40)::int, now() - random() * interval '20 days' FROM logistics.warehouses w CROSS JOIN catalog.products p WHERE random() > 0.25;
INSERT INTO logistics.carriers (name, tracking_url) VALUES ('Coastline Freight','https://track.example.com/c/'),('Parcel North','https://track.example.com/n/'),('Swift & Sons',NULL);
INSERT INTO logistics.shipments (order_id, warehouse_id, carrier_id, status, tracking_code, shipped_at, delivered_at)
SELECT id, 1 + floor(random()*4)::int, 1 + floor(random()*3)::int, CASE WHEN status = 'shipped' THEN (ARRAY['packed','in_transit','customs'])[1 + floor(random()*3)::int] WHEN random() < 0.015 THEN 'returned' ELSE 'delivered' END::logistics.shipment_status,
       upper(substr(md5(id::text), 1, 12)), placed_at + interval '1 day', CASE WHEN status = 'delivered' THEN placed_at + interval '2 days' + random() * interval '9 days' END
FROM sales.orders WHERE status IN ('shipped','delivered');
INSERT INTO logistics.shipment_events (shipment_id, status, location, occurred_at)
SELECT s.id, e.status::logistics.shipment_status, (ARRAY['Portland','Rotterdam','Bristol','Melbourne'])[s.warehouse_id], s.shipped_at + e.lag
FROM logistics.shipments s CROSS JOIN (VALUES ('packed', interval '0'), ('in_transit', interval '7 hours')) e(status, lag);

INSERT INTO analytics.page_events
SELECT now() - (1 - i / 50000.0) * interval '60 days', substr(md5((i / 6)::text), 1, 16), (ARRAY['/','/shop','/shop/espresso','/shop/filter','/product','/cart','/checkout','/account'])[1 + floor(power(random(),1.4)*8)::int],
       (ARRAY[NULL,'google','instagram','newsletter'])[1 + floor(random()*4)::int], floor(power(random(),3)*90000)::int, jsonb_build_object('device', (ARRAY['mobile','desktop','tablet'])[1 + floor(power(random(),1.5)*3)::int], 'ab', random() > 0.5)
FROM generate_series(1, 50000) i;
INSERT INTO analytics.exchange_rates SELECT d::date, c, round((b + sin(extract(epoch from d) / 4000000) * 0.04 + random() * 0.01)::numeric, 6) FROM generate_series(now() - interval '900 days', now(), interval '1 day') d CROSS JOIN (VALUES ('EUR', 1.08), ('GBP', 1.27)) r(c, b);

CREATE VIEW analytics.daily_revenue AS
  SELECT date_trunc('day', o.placed_at)::date AS day, count(*) AS orders, sum(o.total) AS revenue FROM sales.orders o WHERE o.status <> 'cancelled' GROUP BY 1;
CREATE VIEW analytics.product_performance AS
  SELECT p.id AS product_id, p.name, r.country AS origin, sum(i.quantity) AS units, sum(i.quantity * i.unit_price) AS revenue
  FROM catalog.products p JOIN sales.order_items i ON i.product_id = p.id LEFT JOIN catalog.lots l ON l.id = p.lot_id LEFT JOIN catalog.producers pr ON pr.id = l.producer_id LEFT JOIN catalog.regions r ON r.id = pr.region_id GROUP BY 1, 2, 3;
CREATE MATERIALIZED VIEW analytics.account_lifetime_value AS
  SELECT a.id AS account_id, a.name, a.country, count(o.id) AS orders, coalesce(sum(o.total), 0) AS lifetime_value, max(o.placed_at) AS last_order_at FROM identity.accounts a LEFT JOIN sales.orders o ON o.account_id = a.id AND o.status <> 'cancelled' GROUP BY 1, 2, 3;
CREATE UNIQUE INDEX account_ltv_idx ON analytics.account_lifetime_value (account_id);
CREATE VIEW logistics.low_stock AS
  SELECT w.code AS warehouse, p.sku, p.name, s.on_hand, s.reorder_at FROM logistics.stock_levels s JOIN logistics.warehouses w ON w.id = s.warehouse_id JOIN catalog.products p ON p.id = s.product_id WHERE s.on_hand < s.reorder_at;
RESET session_replication_role;
ANALYZE;
