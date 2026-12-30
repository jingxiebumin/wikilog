import "server-only";
import type { Session } from "@/lib/auth/types";
import { AuthError } from "@/lib/auth/errors";
import * as repository from "./resume-image-repository";
import { removeResumeImageOrQueue, storeResumeImage, validateResumeImageSize } from "./resume-image-storage";

export type ResumeImageView = { src: string; updatedAt: string };

function requireAdmin(session: Session): void {
  if (session.role !== "admin" || session.status !== "active" || session.passwordResetRequired) {
    throw new AuthError("FORBIDDEN", "没有访问权限。");
  }
}

function viewFor(image: repository.StoredResumeImage): ResumeImageView {
  return {
    src: `/api/article-images/${encodeURIComponent(image.storageKey)}`,
    updatedAt: new Date(image.updatedAt).toISOString(),
  };
}

export async function getAdminResumeImageView(session: Session): Promise<ResumeImageView | null> {
  requireAdmin(session);
  const image = await repository.findResumeImage();
  return image ? viewFor(image) : null;
}

export async function getPublicResumeImageView(): Promise<ResumeImageView | null> {
  const image = await repository.findResumeImage();
  return image ? viewFor(image) : null;
}

export async function saveAdminResumeImage(
  session: Session,
  input: { bytes: Uint8Array; contentType: string },
): Promise<ResumeImageView> {
  requireAdmin(session);
  validateResumeImageSize(input.bytes.byteLength);
  const stored = await storeResumeImage(input.bytes, input.contentType);
  let replaced: Awaited<ReturnType<typeof repository.replaceResumeImage>>;
  try {
    replaced = await repository.replaceResumeImage(stored.key, session.id);
  } catch (error) {
    await removeResumeImageOrQueue(stored.key);
    throw error;
  }
  if (replaced.previousKey) await removeResumeImageOrQueue(replaced.previousKey);
  return viewFor(replaced.image);
}

export async function deleteAdminResumeImage(session: Session): Promise<null> {
  requireAdmin(session);
  const previousKey = await repository.clearResumeImage(session.id);
  if (previousKey) await removeResumeImageOrQueue(previousKey);
  return null;
}
