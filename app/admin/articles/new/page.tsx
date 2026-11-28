import { notFound, redirect } from "next/navigation";
import { AdminMarkdownEditor } from "@/components/admin-markdown-editor";
import { AuthError } from "@/lib/auth/errors";
import { requireSession } from "@/lib/auth/service";
import { adminArticleFormOptions } from "@/lib/articles/service";

export const dynamic = "force-dynamic";

export default async function NewAdminArticlePage() {
  let operator;
  try {
    operator = await requireSession({ admin: true });
  } catch (error) {
    if (error instanceof AuthError && (error.code === "UNAUTHENTICATED" || error.code === "FORBIDDEN")) notFound();
    redirect("/login");
  }
  const options = await adminArticleFormOptions(operator);
  return <AdminMarkdownEditor categories={options.categories} tags={options.tags} />;
}
