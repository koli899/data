SET NAMES utf8mb4;
-- Development container only: what MariaDB has and MySQL doesn't.
CREATE DATABASE maria_only;
USE maria_only;
CREATE TABLE sensors (
  id UUID NOT NULL DEFAULT uuid() PRIMARY KEY,
  label VARCHAR(40) NOT NULL DEFAULT 'it''s \\ new',
  address INET6 NULL,
  gateway INET4 NULL,
  payload JSON NULL,
  notes LONGTEXT NULL,
  raw_text TEXT NULL CHECK (JSON_VALID(raw_text)),
  position POINT NULL,
  seen_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  battery INT NOT NULL DEFAULT 100 CHECK (battery BETWEEN 0 AND 100),
  reading INT NULL,
  doubled INT AS (reading * 2) VIRTUAL,
  KEY sensors_quiet_idx (label) IGNORED,
  CONSTRAINT reading_or_note CHECK (reading IS NOT NULL OR notes <> 'it''s')
);
INSERT INTO sensors (id, label, address, gateway, payload, notes, position, reading) VALUES
 ('6ccd780c-baba-1026-9564-5b8c656024db', 'Roaster', '2001:db8::1', '10.0.0.1', '{"unit": "C"}', 'warm', POINT(1, 2), 21),
 ('7ccd780c-baba-1026-9564-5b8c656024db', 'Dock', '2001:db8::2', NULL, NULL, NULL, NULL, 4);
CREATE TABLE readings (
  sensor_id UUID NOT NULL,
  at DATETIME NOT NULL,
  value DOUBLE NOT NULL,
  PRIMARY KEY (sensor_id, at),
  CONSTRAINT readings_sensor_fk FOREIGN KEY (sensor_id) REFERENCES sensors (id) ON DELETE CASCADE
);
INSERT INTO readings SELECT s.id, TIMESTAMP '2025-01-01 00:00:00' + INTERVAL n.seq HOUR, n.seq / 3 FROM sensors s JOIN seq_1_to_50 n;
-- Keeps every older version of a row.
CREATE TABLE prices (id INT PRIMARY KEY, price DECIMAL(8,2) NOT NULL) WITH SYSTEM VERSIONING;
INSERT INTO prices VALUES (1, 10.00);
UPDATE prices SET price = 12.50 WHERE id = 1;
CREATE SEQUENCE ticket_numbers;
CREATE VIEW latest AS WITH newest AS (SELECT sensor_id, MAX(at) AS at FROM readings GROUP BY 1)
  SELECT s.label, r.value FROM newest n JOIN readings r ON r.sensor_id = n.sensor_id AND r.at = n.at STRAIGHT_JOIN sensors s ON s.id = r.sensor_id;
/*M!110701 CREATE TABLE notes (id INT PRIMARY KEY, embedding VECTOR(3) NOT NULL, VECTOR INDEX notes_embedding_idx (embedding)) */;
/*M!110701 INSERT INTO notes VALUES (1, VEC_FromText('[0.5,-1,2]')) */;
GRANT SELECT, SHOW VIEW ON maria_only.* TO quarry_reader@'%';
