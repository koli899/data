import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const createdAt = () => integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date());

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: createdAt(),
});

export const sessions = sqliteTable("sessions", {
  /** SHA-256 of the cookie token, so a leaked database can't be used to sign in. */
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [index("sessions_user_idx").on(t.userId)]);

export const connections = sqliteTable("connections", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  engine: text("engine").notNull(),
  host: text("host").notNull(),
  port: integer("port").notNull(),
  database: text("database").notNull(),
  username: text("username").notNull(),
  /** MongoDB: the database that holds the user. */
  authSource: text("auth_source"),
  /** Encrypted JSON: { password, sslCa }. */
  secret: text("secret").notNull(),
  hasCa: integer("has_ca", { mode: "boolean" }).notNull().default(false),
  sslMode: text("ssl_mode").notNull(),
  color: integer("color").notNull().default(1),
  allowWrites: integer("allow_writes", { mode: "boolean" }).notNull().default(false),
  isSample: integer("is_sample", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
  lastConnectedAt: integer("last_connected_at", { mode: "timestamp_ms" }),
}, (t) => [index("connections_user_idx").on(t.userId)]);

export const queryHistory = sqliteTable("query_history", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  connectionId: text("connection_id").references(() => connections.id, { onDelete: "set null" }),
  connectionName: text("connection_name").notNull(),
  sql: text("sql").notNull(),
  mode: text("mode").notNull(),
  source: text("source").notNull(),
  status: text("status").notNull(),
  error: text("error"),
  rowCount: integer("row_count"),
  durationMs: integer("duration_ms").notNull(),
  createdAt: createdAt(),
}, (t) => [index("history_user_time_idx").on(t.userId, t.createdAt)]);

export const savedQueries = sqliteTable("saved_queries", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  connectionId: text("connection_id").notNull().references(() => connections.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sql: text("sql").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [index("saved_user_conn_idx").on(t.userId, t.connectionId)]);

export const auditLog = sqliteTable("audit_log", {
  id: text("id").primaryKey(),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  target: text("target"),
  detail: text("detail"),
  ip: text("ip"),
  createdAt: createdAt(),
}, (t) => [index("audit_user_time_idx").on(t.userId, t.createdAt)]);
