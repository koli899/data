-- Tidewater Coffee for SQLite: a fictional green-coffee importer and roaster.
-- All people, companies and numbers here are generated.
-- It shows what's particular to SQLite: choices as CHECK rules, dates as text and as counted seconds,
-- STRICT and WITHOUT ROWID tables, partial indexes, full-text search and a trigger.
CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cafe', 'roaster', 'retailer', 'distributor')),
  country CHAR(2) NOT NULL,
  credit_limit DECIMAL(10,2) NOT NULL DEFAULT 0 CONSTRAINT credit_limit_not_negative CHECK (credit_limit >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  parent_account_id INTEGER REFERENCES accounts (id) ON DELETE SET NULL, -- set for branches of a larger group
  settings JSON NOT NULL DEFAULT '{}',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX accounts_parent_idx ON accounts (parent_account_id);
CREATE TRIGGER accounts_touch AFTER UPDATE ON accounts WHEN new.updated_at = old.updated_at BEGIN
  UPDATE accounts SET updated_at = CURRENT_TIMESTAMP WHERE id = new.id;
END;

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  full_name TEXT NOT NULL,
  last_seen_at INTEGER, -- seconds since 1970
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX users_name_idx ON users (lower(full_name));
CREATE TABLE user_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  phone TEXT,
  locale TEXT NOT NULL DEFAULT 'en',
  marketing_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  birthday DATE
);
CREATE TABLE memberships (
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('owner', 'admin', 'buyer', 'viewer')),
  joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id, user_id)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);

CREATE TABLE regions (
  id INTEGER PRIMARY KEY,
  country TEXT NOT NULL,
  name TEXT NOT NULL,
  altitude_min INTEGER,
  altitude_max INTEGER,
  CONSTRAINT regions_country_name_key UNIQUE (country, name)
);
CREATE TABLE producers (
  id INTEGER PRIMARY KEY,
  region_id INTEGER NOT NULL REFERENCES regions (id),
  name TEXT NOT NULL,
  certifications TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(certifications)),
  partner_since INTEGER
);
CREATE INDEX producers_region_idx ON producers (region_id);
CREATE TABLE lots (
  id INTEGER PRIMARY KEY,
  producer_id INTEGER NOT NULL REFERENCES producers (id),
  code TEXT NOT NULL UNIQUE,
  process TEXT NOT NULL CHECK (process IN ('washed', 'natural', 'honey', 'anaerobic')),
  cup_score DECIMAL(4,2) CONSTRAINT cup_score_range CHECK (cup_score BETWEEN 0 AND 100),
  harvested_on DATE NOT NULL,
  weight_kg REAL NOT NULL,
  lab_report JSON
);
CREATE INDEX lots_producer_idx ON lots (producer_id);
CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  lot_id INTEGER REFERENCES lots (id) ON DELETE SET NULL,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  price DECIMAL(8,2) NOT NULL CONSTRAINT price_positive CHECK (price > 0),
  weight_g INTEGER NOT NULL DEFAULT 250,
  price_per_kg REAL GENERATED ALWAYS AS (round(price * 1000 / weight_g, 2)) STORED,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX products_lot_idx ON products (lot_id);
CREATE INDEX products_shop_idx ON products (created_at DESC) WHERE is_published;
CREATE VIRTUAL TABLE products_search USING fts5 (name, description, content='products', content_rowid='id');
CREATE TABLE tags (id INTEGER PRIMARY KEY, label TEXT NOT NULL UNIQUE);
CREATE TABLE product_tags (
  product_id INTEGER NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, tag_id)
) WITHOUT ROWID;
CREATE INDEX product_tags_tag_idx ON product_tags (tag_id);

CREATE TABLE addresses (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  line1 TEXT NOT NULL,
  city TEXT NOT NULL,
  postcode TEXT,
  country CHAR(2) NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX addresses_account_idx ON addresses (account_id);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  placed_by INTEGER REFERENCES users (id) ON DELETE SET NULL,
  ship_to_id INTEGER REFERENCES addresses (id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'placed', 'paid', 'shipped', 'delivered', 'cancelled')),
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  total DECIMAL(12,2) NOT NULL DEFAULT 0,
  notes TEXT,
  placed_at DATETIME NOT NULL
);
CREATE INDEX orders_account_idx ON orders (account_id, placed_at DESC);
CREATE INDEX orders_placed_at_idx ON orders (placed_at);
CREATE INDEX orders_placed_by_idx ON orders (placed_by);
CREATE INDEX orders_ship_to_idx ON orders (ship_to_id);
CREATE TABLE order_items (
  order_id INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL,
  product_id INTEGER NOT NULL REFERENCES products (id),
  quantity INTEGER NOT NULL CONSTRAINT quantity_positive CHECK (quantity > 0),
  unit_price DECIMAL(8,2) NOT NULL,
  discount_pct DECIMAL(4,1) NOT NULL DEFAULT 0,
  PRIMARY KEY (order_id, line_no)
);
CREATE INDEX order_items_product_idx ON order_items (product_id);
CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders (id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('card', 'bank_transfer', 'credit_terms')),
  amount DECIMAL(12,2) NOT NULL,
  captured_at DATETIME,
  failure_reason TEXT
);
CREATE TABLE reviews (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CONSTRAINT rating_range CHECK (rating BETWEEN 1 AND 5),
  body TEXT,
  created_at DATETIME NOT NULL,
  UNIQUE (product_id, user_id)
);
CREATE INDEX reviews_user_idx ON reviews (user_id);

-- No primary key on purpose: raw events, append only.
CREATE TABLE page_events (
  occurred_at INTEGER NOT NULL, -- milliseconds since 1970
  session_id TEXT NOT NULL,
  path TEXT NOT NULL,
  referrer TEXT,
  duration_ms INTEGER,
  properties TEXT
);
CREATE INDEX page_events_time_idx ON page_events (occurred_at);
CREATE TABLE exchange_rates (
  day DATE NOT NULL,
  currency CHAR(3) NOT NULL,
  usd_rate REAL NOT NULL,
  PRIMARY KEY (day, currency)
) WITHOUT ROWID;

CREATE TABLE warehouses (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  city TEXT NOT NULL,
  capacity_kg INTEGER NOT NULL,
  latitude REAL,
  longitude REAL
) STRICT;
CREATE TABLE stock_levels (
  warehouse_id INTEGER NOT NULL REFERENCES warehouses (id),
  product_id INTEGER NOT NULL REFERENCES products (id),
  on_hand INTEGER NOT NULL,
  reorder_at INTEGER NOT NULL DEFAULT 20,
  counted_at TEXT NOT NULL,
  PRIMARY KEY (warehouse_id, product_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX stock_levels_product_idx ON stock_levels (product_id);
CREATE TABLE carriers (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, tracking_url TEXT, logo BLOB);
CREATE TABLE shipments (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses (id),
  carrier_id INTEGER REFERENCES carriers (id),
  status TEXT NOT NULL CHECK (status IN ('packed', 'in_transit', 'customs', 'delivered', 'returned')),
  tracking_code TEXT,
  shipped_at DATETIME,
  delivered_at DATETIME
);
CREATE INDEX shipments_order_idx ON shipments (order_id);
CREATE INDEX shipments_warehouse_idx ON shipments (warehouse_id);
CREATE INDEX shipments_carrier_idx ON shipments (carrier_id);
CREATE TABLE shipment_events (
  id INTEGER PRIMARY KEY,
  shipment_id INTEGER NOT NULL REFERENCES shipments (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('packed', 'in_transit', 'customs', 'delivered', 'returned')),
  location TEXT,
  occurred_at DATETIME NOT NULL
);
CREATE INDEX shipment_events_shipment_idx ON shipment_events (shipment_id, occurred_at);

CREATE VIEW daily_revenue AS
  SELECT date(o.placed_at) AS day, count(*) AS orders, round(sum(o.total), 2) AS revenue FROM orders o WHERE o.status <> 'cancelled' GROUP BY 1;
CREATE VIEW product_performance AS
  SELECT p.id AS product_id, p.name, r.country AS origin, sum(i.quantity) AS units, round(sum(i.quantity * i.unit_price), 2) AS revenue
  FROM products p JOIN order_items i ON i.product_id = p.id LEFT JOIN lots l ON l.id = p.lot_id LEFT JOIN producers pr ON pr.id = l.producer_id LEFT JOIN regions r ON r.id = pr.region_id
  GROUP BY 1, 2, 3;
CREATE VIEW low_stock AS
  SELECT w.code AS warehouse, p.sku, p.name, s.on_hand, s.reorder_at
  FROM stock_levels s JOIN warehouses w ON w.id = s.warehouse_id JOIN products p ON p.id = s.product_id WHERE s.on_hand < s.reorder_at;
