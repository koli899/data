// Only for the throwaway test server in docker-compose.yml.
// One user who may only read, kept where most servers keep them, and one who may write, kept in the database itself.
db.getSiblingDB("admin").createUser({ user: "quarry_reader", pwd: "reader-password", roles: [{ role: "read", db: "tidewater" }] });
db.getSiblingDB("tidewater").createUser({ user: "quarry_writer", pwd: "writer-password", roles: [{ role: "readWrite", db: "tidewater" }] });
