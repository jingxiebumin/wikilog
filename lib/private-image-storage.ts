import "server-only";
import { chmod, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { AuthError } from "@/lib/auth/errors";

const extensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const safeKey = /^(?:[0-9a-f-]{36}|resume-[0-9]{13}-[0-9a-f]{8})\.(jpg|png|webp)$/;

export function staticImageExtension(bytes: Uint8Array, contentType: string): string | undefined {
  const extension = extensions[contentType];
  if (!extension) return undefined;
  const buffer = Buffer.from(bytes);
  const valid = contentType === "image/jpeg"
    ? buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
    : contentType === "image/png"
      ? buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && !buffer.includes(Buffer.from("acTL"))
      : buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP" && !buffer.includes(Buffer.from("ANIM"));
  return valid ? extension : undefined;
}

export function privateImageStorageDirectory(): string {
  const directory = process.env.ARTICLE_STORAGE_DIR?.trim();
  if (!directory || process.env.ARTICLE_STORAGE_VERIFIED !== "true") {
    throw new AuthError("STORAGE_UNAVAILABLE", "文章图片存储尚未完成持久性和备份验收。");
  }
  return path.resolve(directory);
}

function safeImagePath(key: string): string {
  if (!safeKey.test(key)) throw new AuthError("NOT_FOUND", "图片不存在。");
  return path.join(/*turbopackIgnore: true*/ privateImageStorageDirectory(), key);
}

export async function writePrivateImage(key: string, bytes: Uint8Array): Promise<void> {
  const filePath = safeImagePath(key);
  const directory = privateImageStorageDirectory();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  await writeFile(filePath, bytes, { flag: "wx", mode: 0o600 });
}

export async function readPrivateImage(key: string): Promise<{ bytes: Uint8Array; contentType: string } | undefined> {
  try {
    return {
      bytes: new Uint8Array(await readFile(safeImagePath(key))),
      contentType: key.endsWith(".jpg") ? "image/jpeg" : key.endsWith(".png") ? "image/png" : "image/webp",
    };
  } catch (error) {
    if (error instanceof AuthError) throw error;
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function removePrivateImage(key: string): Promise<void> {
  try {
    await unlink(safeImagePath(key));
  } catch (error) {
    if (error instanceof AuthError) throw error;
    if (!(typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ENOENT")) throw error;
  }
}
