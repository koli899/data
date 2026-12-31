/** Each part of a connection URL, what it is, and the field of the form it goes to. A test reads them with the app's own parser. */
export type UrlPart = { text: string; name: string; about: string; field?: string };
export type UrlExample = { id: string; label: string; parts: UrlPart[] };

const user = (text = "reader"): UrlPart => ({ text, name: "User", about: "The database user, not your account here. One that can only read is the safest choice.", field: "Username" });
const password: UrlPart = { text: ":s3cret", name: "Password", about: "The password of that user, after a colon. It is encrypted before it’s saved and never shown again.", field: "Password" };
const host = (text = "@db.example.com"): UrlPart => ({ text, name: "Host", about: "The server the database runs on, after an @. A name or an IP address.", field: "Host" });
const port = (n: number): UrlPart => ({ text: `:${n}`, name: "Port", about: `Which door to knock on. ${n} is the usual one, and is filled in when the URL leaves it out.`, field: "Port" });
const database = (about = "A server can hold many databases. This is the one to open."): UrlPart => ({ text: "/shop", name: "Database", about, field: "Database" });

export const URLS: UrlExample[] = [
  {
    id: "postgres", label: "PostgreSQL",
    parts: [
      { text: "postgresql://", name: "Kind of database", about: "Says which engine it is. postgres:// means the same.", field: "Engine" }, user(), password, host(), port(5432), database(),
      { text: "?sslmode=require", name: "Options", about: "Extra settings after a question mark. This one says that the connection has to be encrypted.", field: "SSL" },
    ],
  },
  {
    id: "mysql", label: "MySQL",
    parts: [
      { text: "mysql://", name: "Kind of database", about: "Says which engine it is. For MariaDB, use mariadb:// or choose it in the form.", field: "Engine" }, user(), password, host(), port(3306), database("In MySQL and MariaDB a database and a schema are the same thing. This is the one to open."),
      { text: "?ssl-mode=VERIFY_IDENTITY", name: "Options", about: "Extra settings after a question mark. This one encrypts the connection and checks the server’s certificate.", field: "SSL" },
    ],
  },
  {
    id: "mongodb", label: "MongoDB",
    parts: [
      { text: "mongodb://", name: "Kind of database", about: "Says which engine it is. With +srv, as Atlas writes it, the servers are looked up by name and there is no port.", field: "Engine" }, user(), password, host(), port(27017), database(),
      { text: "?authSource=admin", name: "Options", about: "Extra settings after a question mark. This one says which database holds the user. Leave it out and it’s found for you.", field: "Sign-in database" },
    ],
  },
  {
    id: "sqlite", label: "SQLite",
    parts: [
      { text: "sqlite:", name: "Kind of database", about: "Says which engine it is.", field: "Engine" },
      { text: "shop.db", name: "File", about: "A file inside the server’s SQLite folder. There is no host, user or password.", field: "File" },
    ],
  },
];
