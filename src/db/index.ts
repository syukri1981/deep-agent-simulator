import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";

const databaseUrl = process.env.TURSO_DATABASE_URL ?? process.env.DATABASE_URL ?? "file:./kirin.db";
const authToken = process.env.TURSO_AUTH_TOKEN ?? process.env.DATABASE_AUTH_TOKEN;

const globalForDb = globalThis as typeof globalThis & {
  __radofLibsqlClient?: ReturnType<typeof createClient>;
};

export const client = globalForDb.__radofLibsqlClient ?? createClient({ url: databaseUrl, authToken });
globalForDb.__radofLibsqlClient = client;

export const db = drizzle({ client });
