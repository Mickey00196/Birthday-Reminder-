import fs from "node:fs";
import pg from "pg";

// Postgres "date" als tekst teruggeven (YYYY-MM-DD), zodat tijdzones er niet mee knoeien.
pg.types.setTypeParser(1082, (v) => v);

export function createPool(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("DATABASE_URL ontbreekt.");
  const ssl = /sslmode=require/.test(url) || process.env.PGSSL === "1" ? { rejectUnauthorized: false } : undefined;
  return new pg.Pool({ connectionString: url, ssl, max: 5 });
}

export async function migrate(db) {
  await db.query(fs.readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
}
