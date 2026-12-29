-- Tidewater Coffee for MySQL and MariaDB: a fictional green-coffee importer and roaster.
-- All people, companies and numbers here are generated.
-- MySQL alone runs what's inside /*!80013 ... */, and MariaDB alone what's inside /*M! ... */.
-- Two databases joined by foreign keys, because MySQL uses databases as schemas.
SET NAMES utf8mb4;
CREATE DATABASE IF NOT EXISTS tidewater CHARACTER SET utf8mb4;
CREATE DATABASE tidewater_logistics CHARACTER SET utf8mb4;
USE tidewater;

CREATE TABLE accounts (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  kind ENUM('cafe', 'roaster', 'retailer', 'distributor') NOT NULL,
  country CHAR(2) NOT NULL,
  credit_limit DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  parent_account_id INT UNSIGNED NULL COMMENT 'Set for branches of a larger group',
  settings JSON NOT NULL DEFAULT (JSON_OBJECT()),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY accounts_parent_idx (parent_account_id),
  CONSTRAINT accounts_parent_fk FOREIGN KEY (parent_account_id) REFERENCES accounts (id) ON DELETE SET NULL,
  CONSTRAINT credit_limit_not_negative CHECK (credit_limit >= 0)
) COMMENT 'A business that buys from us';

CREATE TABLE users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  last_seen_at DATETIME(3) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- An index on an expression, so searching by any capitalisation is quick. MariaDB has none.
  /*!80013 KEY users_name_idx ((LOWER(full_name))), */
  UNIQUE KEY users_email_key (email)
);
CREATE TABLE user_profiles (
  user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  phone VARCHAR(30) NULL,
  locale VARCHAR(8) NOT NULL DEFAULT 'en',
  marketing_opt_in TINYINT(1) NOT NULL DEFAULT 0,
  channels SET('email', 'sms', 'post') NOT NULL DEFAULT 'email',
  birthday DATE NULL,
  CONSTRAINT user_profiles_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);
CREATE TABLE memberships (
  account_id INT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  role ENUM('owner', 'admin', 'buyer', 'viewer') NOT NULL DEFAULT 'viewer',
  joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id, user_id),
  KEY memberships_user_idx (user_id),
  CONSTRAINT memberships_account_fk FOREIGN KEY (account_id) REFERENCES accounts (id) ON DELETE CASCADE,
  CONSTRAINT memberships_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE regions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  country VARCHAR(60) NOT NULL,
  name VARCHAR(60) NOT NULL,
  altitude_min SMALLINT UNSIGNED NULL,
  altitude_max SMALLINT UNSIGNED NULL,
  UNIQUE KEY regions_country_name_key (country, name)
);
CREATE TABLE producers (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  region_id INT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  certifications JSON NOT NULL DEFAULT (JSON_ARRAY()),
  partner_since YEAR NULL,
  KEY producers_region_idx (region_id),
  CONSTRAINT producers_region_fk FOREIGN KEY (region_id) REFERENCES regions (id)
);
CREATE TABLE lots (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  producer_id INT UNSIGNED NOT NULL,
  code VARCHAR(20) NOT NULL,
  process ENUM('washed', 'natural', 'honey', 'anaerobic') NOT NULL,
  cup_score DECIMAL(4,2) NULL,
  harvested_on DATE NOT NULL,
  weight_kg DECIMAL(10,1) NOT NULL,
  lab_report JSON NULL,
  UNIQUE KEY lots_code_key (code),
  KEY lots_producer_idx (producer_id),
  CONSTRAINT lots_producer_fk FOREIGN KEY (producer_id) REFERENCES producers (id),
  CONSTRAINT cup_score_range CHECK (cup_score BETWEEN 0 AND 100)
);
CREATE TABLE products (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  lot_id INT UNSIGNED NULL,
  sku VARCHAR(20) NOT NULL,
  name VARCHAR(120) NOT NULL,
  description TEXT NULL,
  price DECIMAL(8,2) NOT NULL,
  weight_g INT NOT NULL DEFAULT 250,
  price_per_kg DECIMAL(10,2) GENERATED ALWAYS AS (price * 1000 / weight_g) STORED,
  is_published TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY products_sku_key (sku),
  KEY products_lot_idx (lot_id),
  KEY products_created_idx (created_at DESC),
  FULLTEXT KEY products_text_idx (name, description),
  CONSTRAINT products_lot_fk FOREIGN KEY (lot_id) REFERENCES lots (id) ON DELETE SET NULL,
  CONSTRAINT price_positive CHECK (price > 0)
);
CREATE TABLE tags (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, label VARCHAR(40) NOT NULL, UNIQUE KEY tags_label_key (label));
CREATE TABLE product_tags (
  product_id INT UNSIGNED NOT NULL,
  tag_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (product_id, tag_id),
  KEY product_tags_tag_idx (tag_id),
  CONSTRAINT product_tags_product_fk FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
  CONSTRAINT product_tags_tag_fk FOREIGN KEY (tag_id) REFERENCES tags (id) ON DELETE CASCADE
);

CREATE TABLE addresses (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id INT UNSIGNED NOT NULL,
  line1 VARCHAR(120) NOT NULL,
  city VARCHAR(60) NOT NULL,
  postcode VARCHAR(12) NULL,
  country CHAR(2) NOT NULL,
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  KEY addresses_account_idx (account_id),
  CONSTRAINT addresses_account_fk FOREIGN KEY (account_id) REFERENCES accounts (id) ON DELETE CASCADE
);
CREATE TABLE orders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id INT UNSIGNED NOT NULL,
  placed_by BIGINT UNSIGNED NULL,
  ship_to_id INT UNSIGNED NULL,
  status ENUM('draft', 'placed', 'paid', 'shipped', 'delivered', 'cancelled') NOT NULL DEFAULT 'draft',
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  total DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  notes VARCHAR(255) NULL,
  placed_at DATETIME NOT NULL,
  KEY orders_account_idx (account_id, placed_at DESC),
  KEY orders_placed_at_idx (placed_at),
  KEY orders_placed_by_idx (placed_by),
  KEY orders_ship_to_idx (ship_to_id),
  CONSTRAINT orders_account_fk FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT orders_placed_by_fk FOREIGN KEY (placed_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT orders_ship_to_fk FOREIGN KEY (ship_to_id) REFERENCES addresses (id) ON DELETE SET NULL
);
CREATE TABLE order_items (
  order_id BIGINT UNSIGNED NOT NULL,
  line_no SMALLINT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  quantity INT NOT NULL,
  unit_price DECIMAL(8,2) NOT NULL,
  discount_pct DECIMAL(4,1) NOT NULL DEFAULT 0.0,
  PRIMARY KEY (order_id, line_no),
  KEY order_items_product_idx (product_id),
  CONSTRAINT order_items_order_fk FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE,
  CONSTRAINT order_items_product_fk FOREIGN KEY (product_id) REFERENCES products (id),
  CONSTRAINT quantity_positive CHECK (quantity > 0)
);
CREATE TABLE payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT UNSIGNED NOT NULL,
  method ENUM('card', 'bank_transfer', 'credit_terms') NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  captured_at DATETIME NULL,
  failure_reason VARCHAR(60) NULL,
  UNIQUE KEY payments_order_key (order_id),
  CONSTRAINT payments_order_fk FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE
);
CREATE TABLE reviews (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  rating TINYINT UNSIGNED NOT NULL,
  body TEXT NULL,
  created_at DATETIME NOT NULL,
  UNIQUE KEY reviews_product_user_key (product_id, user_id),
  KEY reviews_user_idx (user_id),
  CONSTRAINT reviews_product_fk FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
  CONSTRAINT reviews_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT rating_range CHECK (rating BETWEEN 1 AND 5)
);

-- No primary key on purpose: raw events, append only.
CREATE TABLE page_events (
  occurred_at DATETIME(3) NOT NULL,
  session_id CHAR(16) NOT NULL,
  path VARCHAR(120) NOT NULL,
  referrer VARCHAR(60) NULL,
  duration_ms INT UNSIGNED NULL,
  properties JSON NULL,
  KEY page_events_time_idx (occurred_at)
) COMMENT 'Raw storefront events. Append only.';
CREATE TABLE exchange_rates (
  day DATE NOT NULL,
  currency CHAR(3) NOT NULL,
  usd_rate DECIMAL(12,6) NOT NULL,
  PRIMARY KEY (day, currency)
);

USE tidewater_logistics;
CREATE TABLE warehouses (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(10) NOT NULL,
  city VARCHAR(60) NOT NULL,
  capacity_kg INT UNSIGNED NOT NULL,
  location POINT NULL,
  UNIQUE KEY warehouses_code_key (code)
);
CREATE TABLE stock_levels (
  warehouse_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  on_hand INT NOT NULL,
  reorder_at INT NOT NULL DEFAULT 20,
  counted_at DATETIME NOT NULL,
  PRIMARY KEY (warehouse_id, product_id),
  KEY stock_levels_product_idx (product_id),
  CONSTRAINT stock_levels_warehouse_fk FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
  CONSTRAINT stock_levels_product_fk FOREIGN KEY (product_id) REFERENCES tidewater.products (id)
);
CREATE TABLE carriers (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, name VARCHAR(60) NOT NULL, tracking_url VARCHAR(200) NULL, UNIQUE KEY carriers_name_key (name));
CREATE TABLE shipments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT UNSIGNED NOT NULL,
  warehouse_id INT UNSIGNED NOT NULL,
  carrier_id INT UNSIGNED NULL,
  status ENUM('packed', 'in_transit', 'customs', 'delivered', 'returned') NOT NULL,
  tracking_code VARCHAR(20) NULL,
  shipped_at DATETIME NULL,
  delivered_at DATETIME NULL,
  KEY shipments_order_idx (order_id),
  KEY shipments_warehouse_idx (warehouse_id),
  KEY shipments_carrier_idx (carrier_id),
  CONSTRAINT shipments_order_fk FOREIGN KEY (order_id) REFERENCES tidewater.orders (id) ON DELETE CASCADE,
  CONSTRAINT shipments_warehouse_fk FOREIGN KEY (warehouse_id) REFERENCES warehouses (id),
  CONSTRAINT shipments_carrier_fk FOREIGN KEY (carrier_id) REFERENCES carriers (id)
);
CREATE TABLE shipment_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  shipment_id BIGINT UNSIGNED NOT NULL,
  status ENUM('packed', 'in_transit', 'customs', 'delivered', 'returned') NOT NULL,
  location VARCHAR(60) NULL,
  occurred_at DATETIME NOT NULL,
  KEY shipment_events_shipment_idx (shipment_id, occurred_at),
  CONSTRAINT shipment_events_shipment_fk FOREIGN KEY (shipment_id) REFERENCES shipments (id) ON DELETE CASCADE
);
