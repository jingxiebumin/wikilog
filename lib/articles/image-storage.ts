import "server-only";
import { randomUUID } from "node:crypto";
import { appendFile } from "node:fs/promises";
import path from "node:path";
import { AuthError } from "@/lib/auth/errors";
import {
  privateImageStorageDirectory,
  readPrivateImage,
  removePrivateImage,
  staticImageExtension,
  writePrivateImage,
} from "@/lib/private-image-storage";

const extensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export type ArticleImage = { name: string; contentType: string; bytes: Uint8Array };
export type StoredArticleImage = { key: string; name: string; contentType: string };

const MiB = 1024 * 1024;
const maxBytesFromEnv = (): number => {
  const name = "ARTICLE_IMAGE_MAX_BYTES";
  const raw = process.env[name];
  const fallback = 5 * MiB;
  const max = 25 * MiB;
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 1 && value <= max ? value : fallback;
};

export function getArticleImageLimits() {
  return { maxBytes: maxBytesFromEnv() };
}

function validateImage(image: ArticleImage): string {
  const extension = extensions[image.contentType];
  const bytes = Buffer.from(image.bytes);
  const { maxBytes } = getArticleImageLimits();
  if (!extension) throw new AuthError("INVALID_INPUT", "图片仅支持 JPEG、PNG 或 WebP。");
  if (path.extname(image.name).toLowerCase() !== `.${extension}`) {
    throw new AuthError("INVALID_INPUT", "图片文件扩展名与文件类型不匹配。");
  }
  if (bytes.length === 0 || bytes.length > maxBytes) {
    throw new AuthError("INVALID_INPUT", `图片仅支持 JPEG、PNG 或 WebP，单张不能超过 ${Math.ceil(maxBytes / MiB)} MB。`);
  }
  if (staticImageExtension(image.bytes, image.contentType) !== extension) {
    throw new AuthError("INVALID_INPUT", "图片内容与文件类型不匹配，或图片格式暂不支持。");
  }
  return extension;
}

export function validateArticleImageLimits(images: ReadonlyArray<{ size: number }>): void {
  const limits = getArticleImageLimits();
  if (images.some((image) => image.size > limits.maxBytes)) {
    throw new AuthError("INVALID_INPUT", `图片仅支持 JPEG、PNG 或 WebP，单张不能超过 ${Math.ceil(limits.maxBytes / MiB)} MB。`);
  }
}

async function queueArticleImageCleanup(key: string, error: unknown): Promise<void> {
  const directory = privateImageStorageDirectory();
  await appendFile(path.join(directory, ".pending-cleanup.jsonl"), `${JSON.stringify({ key, queuedAt: new Date().toISOString(), reason: error instanceof Error ? error.message : "unknown" })}\n`, { mode: 0o600 });
}

export async function removeOrQueueArticleImages(keys: string[]): Promise<void> {
  for (const key of keys) {
    try {
      await removeArticleImage(key);
    } catch (error) {
      try {
        await queueArticleImageCleanup(key, error);
      } catch (queueError) {
        console.error("Failed to remove or queue article image cleanup", { key, error, queueError });
      }
    }
  }
}

export async function storeArticleImages(images: ArticleImage[]): Promise<StoredArticleImage[]> {
  validateArticleImageLimits(images.map(({ bytes }) => ({ size: bytes.byteLength })));
  const names = new Set<string>();
  const validated = images.map((image) => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(image.name) || image.name === "." || image.name === "..") {
      throw new AuthError("INVALID_INPUT", "图片文件名只能包含英文、数字、点、下划线和连字符。");
    }
    if (names.has(image.name)) throw new AuthError("INVALID_INPUT", "本次上传不能包含重名图片。");
    names.add(image.name);
    return { image, extension: validateImage(image) };
  });
  const stored: StoredArticleImage[] = [];
  try {
    for (const { image, extension } of validated) {
      const key = `${randomUUID()}.${extension}`;
      stored.push({ key, name: image.name, contentType: image.contentType });
      await writePrivateImage(key, image.bytes);
    }
    return stored;
  } catch (error) {
    await removeOrQueueArticleImages(stored.map(({ key }) => key));
    throw error;
  }
}

export async function readArticleImage(key: string): Promise<{ bytes: Uint8Array; contentType: string } | undefined> {
  return readPrivateImage(key);
}

export async function removeArticleImage(key: string): Promise<void> {
  await removePrivateImage(key);
}

export function articleImageKeyFromUrl(value: string): string | undefined {
  const match = /^\/api\/article-images\/([A-Za-z0-9._-]+)$/.exec(value);
  return match?.[1];
}
