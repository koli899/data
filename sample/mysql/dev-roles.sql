SET NAMES utf8mb4;
-- Development container only: extra databases with awkward contents, then the users.
CREATE DATABASE archive;
CREATE DATABASE `Odd Names`;
USE `Odd Names`;
-- Awkward names on purpose: quoting has to survive them.
CREATE TABLE `Mixed.Case ``Table```(`user` VARCHAR(60) PRIMARY KEY, `Select` INT, `sp ace` JSON);
INSERT INTO `Mixed.Case ``Table``` VALUES ('a''b', 1, '{"k": "v"}'), ('100%_x\\', 2, NULL), ('pipe|percent%', 3, NULL);
CREATE TABLE measurements (at DATETIME NOT NULL, value DOUBLE) PARTITION BY RANGE (YEAR(at)) (PARTITION p2024 VALUES LESS THAN (2025), PARTITION p2025 VALUES LESS THAN (2026));
INSERT INTO measurements WITH RECURSIVE s (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 400) SELECT DATE '2024-06-01' + INTERVAL n DAY, n / 3 FROM s;
CREATE TABLE big_numbers (id BIGINT UNSIGNED PRIMARY KEY, precise DECIMAL(50,28), approx FLOAT, exact_bits BIT(12), flag BIT(1));
INSERT INTO big_numbers VALUES (18446744073709551615, 0.1234567890123456789012345678, 0.1, b'101010101010', b'1'), (9007199254740993, -1.5, 2.5, b'1', b'0');
CREATE TABLE devices (id BINARY(16) PRIMARY KEY, label VARCHAR(40), firmware BLOB, state TINYINT(1));
INSERT INTO devices VALUES (UUID_TO_BIN('6ccd780c-baba-1026-9564-5b8c656024db'), 'Roaster', REPEAT(x'00FF', 2000), 1), (UUID_TO_BIN('7ccd780c-baba-1026-9564-5b8c656024db'), 'Scale', NULL, 2);

CREATE USER quarry_reader@'%' IDENTIFIED BY 'reader-password';
GRANT SELECT, SHOW VIEW ON tidewater.* TO quarry_reader@'%';
GRANT SELECT ON tidewater_logistics.* TO quarry_reader@'%';
GRANT SELECT ON `Odd Names`.* TO quarry_reader@'%';
GRANT SELECT ON archive.* TO quarry_reader@'%';
CREATE USER quarry_admin@'%' IDENTIFIED BY 'admin-password';
GRANT ALL ON *.* TO quarry_admin@'%';
ANALYZE TABLE tidewater.accounts, tidewater.users, tidewater.user_profiles, tidewater.memberships, tidewater.regions, tidewater.producers, tidewater.lots, tidewater.products, tidewater.tags, tidewater.product_tags,
  tidewater.addresses, tidewater.orders, tidewater.order_items, tidewater.payments, tidewater.reviews, tidewater.page_events, tidewater.exchange_rates,
  tidewater_logistics.warehouses, tidewater_logistics.stock_levels, tidewater_logistics.carriers, tidewater_logistics.shipments, tidewater_logistics.shipment_events, measurements;
