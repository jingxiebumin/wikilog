import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: ".env.local" });
config({ path: ".env" });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required. Copy .env.example to .env.local or export DATABASE_URL.");
}

const sqlPath = fileURLToPath(new URL("../db/cleanup-soft-deleted-content.sql", import.meta.url));
const sql = await readFile(sqlPath, "utf8");
const pool = new Pool({ connectionString, max: 1, application_name: "wikilog-cleanup" });
const client = await pool.connect();

try {
  await client.query(sql);
  process.stdout.write("已清理软删除内容。\n");
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  client.release();
  await pool.end();
}
