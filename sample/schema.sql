-- Tidewater Coffee: a fictional green-coffee importer and roaster.
-- All people, companies and numbers here are generated.
CREATE SCHEMA identity;
CREATE SCHEMA catalog;
CREATE SCHEMA sales;
CREATE SCHEMA logistics;
CREATE SCHEMA analytics;
COMMENT ON SCHEMA identity IS 'Accounts, people and access';
COMMENT ON SCHEMA catalog IS 'Where coffee comes from and what we sell';
COMMENT ON SCHEMA sales IS 'Orders, payments and reviews';
COMMENT ON SCHEMA logistics IS 'Stock and shipments';
COMMENT ON SCHEMA analytics IS 'Reporting and raw events';

CREATE TYPE identity.account_kind AS ENUM ('cafe', 'roaster', 'retailer', 'distributor');
CREATE TYPE identity.member_role AS ENUM ('owner', 'admin', 'buyer', 'viewer');
CREATE TYPE catalog.process AS ENUM ('washed', 'natural', 'honey', 'anaerobic');
CREATE TYPE sales.order_status AS ENUM ('draft', 'placed', 'paid', 'shipped', 'delivered', 'cancelled');
CREATE TYPE sales.payment_method AS ENUM ('card', 'bank_transfer', 'credit_terms');
CREATE TYPE logistics.shipment_status AS ENUM ('packed', 'in_transit', 'customs', 'delivered', 'returned');

-- identity
CREATE TABLE identity.accounts (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  kind identity.account_kind NOT NULL,
  country char(2) NOT NULL,
  credit_limit numeric(10,2) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  parent_account_id int REFERENCES identity.accounts ON DELETE SET NULL,
  settings jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_limit_not_negative CHECK (credit_limit >= 0)
);
COMMENT ON TABLE identity.accounts IS 'A business that buys from us';
COMMENT ON COLUMN identity.accounts.parent_account_id IS 'Set for branches of a larger group';
CREATE TABLE identity.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE identity.user_profiles (
  user_id uuid PRIMARY KEY REFERENCES identity.users ON DELETE CASCADE,
  phone text,
  locale text NOT NULL DEFAULT 'en',
  marketing_opt_in boolean NOT NULL DEFAULT false,
  birthday date
);
CREATE TABLE identity.memberships (
  account_id int REFERENCES identity.accounts ON DELETE CASCADE,
  user_id uuid REFERENCES identity.users ON DELETE CASCADE,
  role identity.member_role NOT NULL DEFAULT 'viewer',
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, user_id)
);
CREATE INDEX memberships_user_idx ON identity.memberships (user_id);

-- catalog
CREATE TABLE catalog.regions (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  country text NOT NULL,
  name text NOT NULL,
  altitude_m int4range,
  UNIQUE (country, name)
);
CREATE TABLE catalog.producers (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  region_id int NOT NULL REFERENCES catalog.regions,
  name text NOT NULL,
  certifications text[] NOT NULL DEFAULT '{}',
  partner_since date
);
CREATE INDEX producers_region_idx ON catalog.producers (region_id);
CREATE TABLE catalog.lots (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  producer_id int NOT NULL REFERENCES catalog.producers,
  code text NOT NULL UNIQUE,
  process catalog.process NOT NULL,
  cup_score numeric(4,2) CHECK (cup_score BETWEEN 0 AND 100),
  harvested_on date NOT NULL,
  weight_kg numeric(10,1) NOT NULL,
  tasting_notes text[],
  lab_report jsonb
);
CREATE INDEX lots_producer_idx ON catalog.lots (producer_id);
CREATE TABLE catalog.products (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lot_id int REFERENCES catalog.lots ON DELETE SET NULL,
  sku text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  price numeric(8,2) NOT NULL CHECK (price > 0),
  weight_g int NOT NULL DEFAULT 250,
  price_per_kg numeric(10,2) GENERATED ALWAYS AS (price * 1000 / weight_g) STORED,
  is_published boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX products_lot_idx ON catalog.products (lot_id);
CREATE INDEX products_published_idx ON catalog.products (created_at DESC) WHERE is_published;
CREATE TABLE catalog.tags (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, label text NOT NULL UNIQUE);
CREATE TABLE catalog.product_tags (
  product_id int REFERENCES catalog.products ON DELETE CASCADE,
  tag_id int REFERENCES catalog.tags ON DELETE CASCADE,
  PRIMARY KEY (product_id, tag_id)
);
CREATE INDEX product_tags_tag_idx ON catalog.product_tags (tag_id);

-- sales
CREATE TABLE sales.addresses (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id int NOT NULL REFERENCES identity.accounts ON DELETE CASCADE,
  line1 text NOT NULL,
  city text NOT NULL,
  postcode text,
  country char(2) NOT NULL,
  is_default boolean NOT NULL DEFAULT false
);
CREATE INDEX addresses_account_idx ON sales.addresses (account_id);
CREATE TABLE sales.orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id int NOT NULL REFERENCES identity.accounts,
  placed_by uuid REFERENCES identity.users ON DELETE SET NULL,
  ship_to_id int REFERENCES sales.addresses ON DELETE SET NULL,
  status sales.order_status NOT NULL DEFAULT 'draft',
  currency char(3) NOT NULL DEFAULT 'USD',
  total numeric(12,2) NOT NULL DEFAULT 0,
  notes text,
  placed_at timestamptz NOT NULL
);
CREATE INDEX orders_account_idx ON sales.orders (account_id, placed_at DESC);
CREATE INDEX orders_placed_at_idx ON sales.orders (placed_at);
CREATE INDEX orders_placed_by_idx ON sales.orders (placed_by);
CREATE TABLE sales.order_items (
  order_id bigint REFERENCES sales.orders ON DELETE CASCADE,
  line_no smallint,
  product_id int NOT NULL REFERENCES catalog.products,
  quantity int NOT NULL CHECK (quantity > 0),
  unit_price numeric(8,2) NOT NULL,
  discount_pct numeric(4,1) NOT NULL DEFAULT 0,
  PRIMARY KEY (order_id, line_no)
);
CREATE TABLE sales.payments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id bigint NOT NULL UNIQUE REFERENCES sales.orders ON DELETE CASCADE,
  method sales.payment_method NOT NULL,
  amount numeric(12,2) NOT NULL,
  captured_at timestamptz,
  failure_reason text
);
CREATE TABLE sales.reviews (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id int NOT NULL REFERENCES catalog.products ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES identity.users ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text,
  created_at timestamptz NOT NULL,
  UNIQUE (product_id, user_id)
);

-- logistics
CREATE TABLE logistics.warehouses (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL UNIQUE,
  city text NOT NULL,
  capacity_kg int NOT NULL
);
CREATE TABLE logistics.stock_levels (
  warehouse_id int REFERENCES logistics.warehouses,
  product_id int REFERENCES catalog.products,
  on_hand int NOT NULL,
  reorder_at int NOT NULL DEFAULT 20,
  counted_at timestamptz NOT NULL,
  PRIMARY KEY (warehouse_id, product_id)
);
CREATE INDEX stock_levels_product_idx ON logistics.stock_levels (product_id);
CREATE TABLE logistics.carriers (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL UNIQUE, tracking_url text);
CREATE TABLE logistics.shipments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES sales.orders ON DELETE CASCADE,
  warehouse_id int NOT NULL REFERENCES logistics.warehouses,
  carrier_id int REFERENCES logistics.carriers,
  status logistics.shipment_status NOT NULL,
  tracking_code text,
  shipped_at timestamptz,
  delivered_at timestamptz
);
CREATE INDEX shipments_order_idx ON logistics.shipments (order_id);
CREATE TABLE logistics.shipment_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shipment_id bigint NOT NULL REFERENCES logistics.shipments ON DELETE CASCADE,
  status logistics.shipment_status NOT NULL,
  location text,
  occurred_at timestamptz NOT NULL
);
CREATE INDEX shipment_events_shipment_idx ON logistics.shipment_events (shipment_id, occurred_at);

-- analytics
CREATE TABLE analytics.page_events (
  occurred_at timestamptz NOT NULL,
  session_id text NOT NULL,
  path text NOT NULL,
  referrer text,
  duration_ms int,
  properties jsonb
);
CREATE INDEX page_events_time_idx ON analytics.page_events USING brin (occurred_at);
COMMENT ON TABLE analytics.page_events IS 'Raw storefront events. Append only.';
CREATE TABLE analytics.exchange_rates (day date, currency char(3), usd_rate numeric(12,6) NOT NULL, PRIMARY KEY (day, currency));
