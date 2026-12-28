-- Development container only: a read-only role, and a second database to switch to.
CREATE ROLE quarry_reader LOGIN PASSWORD 'reader-password';
GRANT USAGE ON SCHEMA identity, catalog, sales, logistics, analytics TO quarry_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA identity, catalog, sales, logistics, analytics TO quarry_reader;
CREATE DATABASE archive;
-- Awkward names on purpose: quoting has to survive them.
CREATE SCHEMA "Odd Names";
CREATE TABLE "Odd Names"."Mixed.Case ""Table""" ("user" text PRIMARY KEY, "Select" int, "sp ace" jsonb);
INSERT INTO "Odd Names"."Mixed.Case ""Table""" VALUES ('a''b', 1, '{"k": "v"}'), ('100%_x\', 2, NULL);
CREATE TABLE "Odd Names".measurements (at timestamptz NOT NULL, value float8) PARTITION BY RANGE (at);
CREATE TABLE "Odd Names".measurements_2024 PARTITION OF "Odd Names".measurements FOR VALUES FROM ('2024-01-01') TO ('2025-01-01');
CREATE TABLE "Odd Names".measurements_2025 PARTITION OF "Odd Names".measurements FOR VALUES FROM ('2025-01-01') TO ('2026-01-01');
INSERT INTO "Odd Names".measurements SELECT '2024-06-01'::timestamptz + i * interval '1 day', i / 3.0 FROM generate_series(1, 400) i;
CREATE TABLE "Odd Names".big_numbers (id bigint PRIMARY KEY, precise numeric);
INSERT INTO "Odd Names".big_numbers VALUES (9223372036854775807, 0.1234567890123456789012345678);
GRANT USAGE ON SCHEMA "Odd Names" TO quarry_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA "Odd Names" TO quarry_reader;
ANALYZE;
CREATE TABLE public.quarry_seeded ();
