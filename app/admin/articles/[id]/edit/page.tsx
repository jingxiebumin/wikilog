import { notFound, redirect } from "next/navigation";
import { AdminMarkdownEditor } from "@/components/admin-markdown-editor";
import { AuthError } from "@/lib/auth/errors";
import { requireSession } from "@/lib/auth/service";
import { adminArticleFormOptions, adminCurrentArticle } from "@/lib/articles/service";

export const dynamic = "force-dynamic";

export default async function EditAdminArticlePage({ params }: { params: Promise<{ id: string }> }) {
  let operator;
  try {
    operator = await requireSession({ admin: true });
  } catch (error) {
    if (error instanceof AuthError && (error.code === "UNAUTHENTICATED" || error.code === "FORBIDDEN")) notFound();
    redirect("/login");
  }
  const { id } = await params;
  const [article, options] = await Promise.all([adminCurrentArticle(operator, id), adminArticleFormOptions(operator)]);
  if (!article) notFound();
  return <AdminMarkdownEditor categories={options.categories} initialArticle={article} tags={options.tags} />;
}
