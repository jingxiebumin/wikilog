import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESUME_IMAGE_MAX_BYTES } from "@/lib/admin-settings/resume-image-storage";

const state = vi.hoisted(() => ({ database: undefined as PGlite | undefined, token: "admin-session-token" }));

vi.mock("@/lib/db", () => ({
  hasDatabase: true,
  pool: {
    query: (...args: Parameters<PGlite["query"]>) => state.database!.query(...args),
    connect: async () => ({
      query: (...args: Parameters<PGlite["query"]>) => state.database!.query(...args),
      release: () => undefined,
    }),
  },
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: state.token }) }) }));

const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const jpeg = new Uint8Array([255, 216, 255, 224, 1, 2, 3]);

function uploadForm(bytes: Uint8Array<ArrayBuffer>, type = "image/png", name = "resume.png") {
  const form = new FormData();
  form.set("image", new File([bytes], name, { type }));
  return form;
}

describe("admin resume image routes", () => {
  let database: PGlite;
  let directory: string;
  let route: typeof import("@/app/api/admin/resume-image/route");
  let imageRoute: typeof import("@/app/api/article-images/[key]/route");

  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv("AUTH_ENABLED", "true");
    directory = await mkdtemp(path.join(os.tmpdir(), "wikilog-resume-image-"));
    vi.stubEnv("ARTICLE_STORAGE_DIR", directory);
    vi.stubEnv("ARTICLE_STORAGE_VERIFIED", "true");
    state.token = "admin-session-token";
    database = new PGlite();
    state.database = database;
    const migrationsPath = path.join(process.cwd(), "db/migrations");
    const migrationFiles = (await readdir(migrationsPath)).filter((file) => /^\d+_.*\.sql$/.test(file)).sort();
    for (const file of migrationFiles) {
      await database.exec(await readFile(path.join(migrationsPath, file), "utf8"));
    }
    const admin = await database.query<{ id: string }>(`
      INSERT INTO users (email, display_name, password_hash, role, status)
      VALUES ('admin@example.test', 'Admin', 'hash', 'admin', 'active') RETURNING id
    `);
    const reader = await database.query<{ id: string }>(`
      INSERT INTO users (email, display_name, password_hash, role, status)
      VALUES ('reader@example.test', 'Reader', 'hash', 'reader', 'active') RETURNING id
    `);
    for (const [userId, token] of [[admin.rows[0].id, "admin-session-token"], [reader.rows[0].id, "reader-session-token"]]) {
      await database.query(
        "INSERT INTO reader_sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 day')",
        [userId, tokenHash(token)],
      );
    }
    route = await import("@/app/api/admin/resume-image/route");
    imageRoute = await import("@/app/api/article-images/[key]/route");
  });

  afterEach(async () => {
    state.database = undefined;
    vi.unstubAllEnvs();
    await database.close();
    await rm(directory, { recursive: true, force: true });
  });

  it("allows only an administrator to upload and read the current resume image", async () => {
    const denied = new Request("http://localhost/api/admin/resume-image", { method: "POST", body: uploadForm(png) });
    state.token = "unknown-session";
    expect((await route.POST(denied)).status).toBe(404);
    state.token = "reader-session-token";
    expect((await route.POST(new Request("http://localhost/api/admin/resume-image", { method: "POST", body: uploadForm(png) }))).status).toBe(404);

    state.token = "admin-session-token";
    const uploaded = await route.POST(new Request("http://localhost/api/admin/resume-image", { method: "POST", body: uploadForm(png) }));
    expect(uploaded.status).toBe(200);
    const payload = await uploaded.json() as { image: { src: string; updatedAt: string } };
    expect(payload.image.src).toMatch(/^\/api\/article-images\/resume-\d{13}-[0-9a-f]{8}\.png$/);
    expect(Number.isNaN(Date.parse(payload.image.updatedAt))).toBe(false);

    const listed = await route.GET();
    await expect(listed.json()).resolves.toEqual({ image: payload.image });
    const key = payload.image.src.split("/").at(-1)!;
    const imageResponse = await imageRoute.GET(
      new Request(`http://localhost${payload.image.src}`),
      { params: Promise.resolve({ key }) },
    );
    expect(imageResponse.status).toBe(200);
    expect(imageResponse.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await imageResponse.arrayBuffer())).toEqual(png);
  });

  it("rejects unsupported, oversized, and spoofed files without changing the current image", async () => {
    const uploaded = await route.POST(new Request("http://localhost/api/admin/resume-image", { method: "POST", body: uploadForm(png) }));
    const original = await uploaded.json() as { image: { src: string; updatedAt: string } };
    const originalKey = original.image.src.split("/").at(-1)!;

    const invalidUploads = [
      uploadForm(png, "image/gif", "resume.gif"),
      uploadForm(new Uint8Array([1, 2, 3]), "image/png", "resume.png"),
      uploadForm(new Uint8Array(RESUME_IMAGE_MAX_BYTES + 1), "image/png", "resume.png"),
    ];
    for (const form of invalidUploads) {
      const response = await route.POST(new Request("http://localhost/api/admin/resume-image", { method: "POST", body: form }));
      expect(response.status).toBe(400);
    }

    await expect(route.GET().then((response) => response.json())).resolves.toEqual(original);
    expect(await readdir(directory)).toEqual([originalKey]);
    const imageResponse = await imageRoute.GET(
      new Request(`http://localhost${original.image.src}`),
      { params: Promise.resolve({ key: originalKey }) },
    );
    expect(imageResponse.status).toBe(200);
    expect(new Uint8Array(await imageResponse.arrayBuffer())).toEqual(png);
  });

  it("keeps one current image while replacing and removes both file and record on delete", async () => {
    const first = await route.POST(new Request("http://localhost/api/admin/resume-image", {
      method: "POST",
      body: uploadForm(png, "image/png", "ZhangSan-private-resume.png"),
    }));
    const original = await first.json() as { image: { src: string; updatedAt: string } };
    const originalKey = original.image.src.split("/").at(-1)!;
    expect(originalKey).not.toMatch(/zhangsan|private/i);

    const replaced = await route.POST(new Request("http://localhost/api/admin/resume-image", {
      method: "POST",
      body: uploadForm(jpeg, "image/jpeg", "LiSi-resume.jpg"),
    }));
    expect(replaced.status).toBe(200);
    const current = await replaced.json() as { image: { src: string; updatedAt: string } };
    const currentKey = current.image.src.split("/").at(-1)!;
    expect(currentKey).toMatch(/^resume-\d{13}-[0-9a-f]{8}\.jpg$/);
    expect(currentKey).not.toBe(originalKey);
    expect(await readdir(directory)).toEqual([currentKey]);
    await expect(database.query("SELECT count(*)::int AS count, min(storage_key) AS storage_key FROM resume_image"))
      .resolves.toMatchObject({ rows: [{ count: 1, storage_key: currentKey }] });
    expect((await imageRoute.GET(
      new Request(`http://localhost${original.image.src}`),
      { params: Promise.resolve({ key: originalKey }) },
    )).status).toBe(404);

    const removed = await route.DELETE();
    expect(removed.status).toBe(200);
    await expect(removed.json()).resolves.toEqual({ image: null });
    expect(await readdir(directory)).toEqual([]);
    await expect(database.query("SELECT storage_key FROM resume_image")).resolves.toMatchObject({ rows: [{ storage_key: null }] });
    await expect(route.GET().then((response) => response.json())).resolves.toEqual({ image: null });
    expect((await route.DELETE()).status).toBe(200);
  });
});
