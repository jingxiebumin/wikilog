import "server-only";
import type { QueryResultRow } from "pg";
import { pool } from "@/lib/db";

type Database = NonNullable<typeof pool>;
export type StoredResumeImage = { storageKey: string; updatedAt: Date | string };

const database = (): Database => {
  if (!pool) throw new Error("Database is unavailable.");
  return pool;
};

export async function findResumeImage(): Promise<StoredResumeImage | undefined> {
  const result = await database().query<{ storage_key: string; updated_at: Date | string } & QueryResultRow>(
    "SELECT storage_key, updated_at FROM resume_image WHERE singleton = true AND storage_key IS NOT NULL",
  );
  const row = result.rows[0];
  return row ? { storageKey: row.storage_key, updatedAt: row.updated_at } : undefined;
}

export async function isCurrentResumeImage(storageKey: string): Promise<boolean> {
  const result = await database().query<{ current: boolean } & QueryResultRow>(
    "SELECT EXISTS (SELECT 1 FROM resume_image WHERE singleton = true AND storage_key = $1) AS current",
    [storageKey],
  );
  return result.rows[0]?.current ?? false;
}

export async function replaceResumeImage(storageKey: string, actorId: string): Promise<{ image: StoredResumeImage; previousKey?: string }> {
  const client = await database().connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{ storage_key: string | null } & QueryResultRow>(
      "SELECT storage_key FROM resume_image WHERE singleton = true FOR UPDATE",
    );
    if (!current.rows[0]) throw new Error("Resume image settings are unavailable.");
    const updated = await client.query<{ updated_at: Date | string } & QueryResultRow>(`
      UPDATE resume_image
      SET storage_key = $1, updated_at = now(), updated_by = $2
      WHERE singleton = true
      RETURNING updated_at
    `, [storageKey, actorId]);
    await client.query("COMMIT");
    return {
      image: { storageKey, updatedAt: updated.rows[0].updated_at },
      previousKey: current.rows[0].storage_key ?? undefined,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function clearResumeImage(actorId: string): Promise<string | undefined> {
  const client = await database().connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{ storage_key: string | null } & QueryResultRow>(
      "SELECT storage_key FROM resume_image WHERE singleton = true FOR UPDATE",
    );
    if (!current.rows[0]) throw new Error("Resume image settings are unavailable.");
    await client.query(
      "UPDATE resume_image SET storage_key = NULL, updated_at = now(), updated_by = $1 WHERE singleton = true",
      [actorId],
    );
    await client.query("COMMIT");
    return current.rows[0].storage_key ?? undefined;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
