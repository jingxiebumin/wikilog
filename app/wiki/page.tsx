import type { Metadata } from "next";
import { WikiGraph } from "@/components/wiki-graph";
import { listPublishedWikiPages } from "@/lib/wiki/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "知识图谱",
  description: "按主题浏览已发布 Wiki 页面及其关联关系。",
};

export default async function WikiPage() {
  const pages = await listPublishedWikiPages();
  return <WikiGraph pages={pages} />;
}
