import "server-only";
import { randomBytes } from "node:crypto";
import { appendFile } from "node:fs/promises";
import path from "node:path";
import { AuthError } from "@/lib/auth/errors";
import {
  privateImageStorageDirectory,
  removePrivateImage,
  staticImageExtension,
  writePrivateImage,
} from "@/lib/private-image-storage";

export const RESUME_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

export function validateResumeImageSize(size: number): void {
  if (size <= 0) throw new AuthError("INVALID_INPUT", "请选择简历图片。");
  if (size > RESUME_IMAGE_MAX_BYTES) {
    throw new AuthError("INVALID_INPUT", "简历图片仅支持 JPG、PNG 或 WebP，单张不能超过 10 MB。");
  }
}

export async function storeResumeImage(bytes: Uint8Array, contentType: string): Promise<{ key: string; contentType: string }> {
  validateResumeImageSize(bytes.byteLength);
  const extension = staticImageExtension(bytes, contentType);
  if (!extension) throw new AuthError("INVALID_INPUT", "简历图片仅支持 JPG、PNG 或 WebP，且文件内容必须与类型一致。");
  const key = `resume-${Date.now()}-${randomBytes(4).toString("hex")}.${extension}`;
  await writePrivateImage(key, bytes);
  return { key, contentType };
}

export async function removeResumeImageOrQueue(key: string): Promise<void> {
  try {
    await removePrivateImage(key);
  } catch (error) {
    try {
      const directory = privateImageStorageDirectory();
      await appendFile(path.join(directory, ".pending-cleanup.jsonl"), `${JSON.stringify({ key, queuedAt: new Date().toISOString(), reason: error instanceof Error ? error.message : "unknown" })}\n`, { mode: 0o600 });
    } catch (queueError) {
      console.error("Failed to remove or queue resume image cleanup", { key, error, queueError });
    }
  }
}
