--
-- PostgreSQL database dump
--

\restrict 6mTQfTqO0pX9fZbqk2v1nYh8b3

-- Dumped from database version 16.4 (Debian 16.4-1.pgdg120+1)
-- Dumped by pg_dump version 16.4 (Debian 16.4-1.pgdg120+1)

SET statement_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET row_security = off;

--
-- Name: shop; Type: SCHEMA; Schema: -; Owner: owner
--

CREATE SCHEMA shop;


ALTER SCHEMA shop OWNER TO owner;

CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;


--
-- Name: EXTENSION citext; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION citext IS 'data type for case-insensitive character strings';


CREATE EXTENSION IF NOT EXISTS timescaledb WITH SCHEMA public;

CREATE TYPE shop.state AS ENUM (
    'new',
    'paid; not sent'
);


ALTER TYPE shop.state OWNER TO owner;

--
-- Name: touch(); Type: FUNCTION; Schema: shop; Owner: owner
--

CREATE FUNCTION shop.touch() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
BEGIN
  -- This runs when a row is written; it must not run while loading.
  RAISE EXCEPTION 'triggers ran while loading; %', $a$it's$a$;
  RETURN NEW;
END;
$_$;


ALTER FUNCTION shop.touch() OWNER TO owner;

CREATE FUNCTION shop.twice(n integer) RETURNS integer
    LANGUAGE sql IMMUTABLE
    BEGIN ATOMIC
 SELECT (twice.n * 2);
END;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: orders; Type: TABLE; Schema: shop; Owner: owner
--

CREATE TABLE shop.orders (
    id bigint NOT NULL,
    person_id integer NOT NULL,
    state shop.state DEFAULT 'new'::shop.state NOT NULL,
    total numeric(30,10),
    note text,
    data jsonb,
    placed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE shop.orders OWNER TO owner;

COMMENT ON TABLE shop.orders IS 'What people bought; it''s "quoted"';


ALTER TABLE shop.orders ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME shop.orders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


CREATE TABLE shop.people (
    id integer NOT NULL,
    email public.citext NOT NULL,
    manager_id integer
);


ALTER TABLE shop.people OWNER TO owner;

CREATE TABLE shop."Empty One" (
    id integer NOT NULL
);

CREATE VIEW shop.paid AS
 SELECT orders.id,
    orders.total
   FROM shop.orders
  WHERE (orders.state = 'paid; not sent'::shop.state);


CREATE TABLE shop.readings (
    at timestamp with time zone
)
USING columnar;

--
-- Data for Name: orders; Type: TABLE DATA; Schema: shop; Owner: owner
--

COPY shop.orders (id, person_id, state, total, note, data, placed_at) FROM stdin;
9007199254740993	2	paid; not sent	12345678901234567890.0123456789	line one\nline two; it's	{"a": 1}	2026-01-02 03:04:05.678901+00
2	1	new	\N	\\.	\N	2026-01-03 00:00:00+00
3	1	new	0.0000000000	-- $$ /* '	\N	2026-01-04 00:00:00+00
\.


COPY shop.people (id, email, manager_id) FROM stdin;
2	Ana@Example.com	1
1	boss@example.com	\N
\.


COPY shop."Empty One" (id) FROM stdin;
\.


SELECT pg_catalog.setval('shop.orders_id_seq', 3, true);


ALTER TABLE ONLY shop.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY shop.people
    ADD CONSTRAINT people_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX people_email_idx ON shop.people USING btree (email);

CREATE TRIGGER orders_touch BEFORE INSERT ON shop.orders FOR EACH ROW EXECUTE FUNCTION shop.touch();

ALTER TABLE ONLY shop.orders
    ADD CONSTRAINT orders_person_id_fkey FOREIGN KEY (person_id) REFERENCES shop.people(id) ON DELETE CASCADE;

ALTER TABLE ONLY shop.people
    ADD CONSTRAINT people_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES shop.people(id);

GRANT SELECT ON TABLE shop.orders TO reporting;

--
-- PostgreSQL database dump complete
--

\unrestrict 6mTQfTqO0pX9fZbqk2v1nYh8b3
