import { createMysqlAdapter } from "@/server/adapters/mysql";
import { mysqlSuite, testServer } from "./mysql-suite";

mysqlSuite("mysql", createMysqlAdapter, await testServer("mysql", Number(process.env.MYSQL_TEST_PORT ?? 53306)));
