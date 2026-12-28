import type { Metadata } from "next";
import { WikiGraph } from "@/components/wiki-graph";
import { listPublishedWikiPages } from "@/lib/wiki/service";
import { buildWikiGraphModel } from "@/lib/wiki/graph-model";
import { fitWikiGraphModel } from "@/lib/wiki/graph-layout";
import type { PublishedWikiPage } from "@/lib/wiki/repository";

async function previewPages(): Promise<PublishedWikiPage[]> {
  const categories = [
    { slug: "ai", name: "人工智能" }, { slug: "frontend", name: "前端" },
    { slug: "backend", name: "后端" }, { slug: "reading", name: "阅读" },
  ];
  const titles = [
    "检索增强生成中的知识边界设计", "组件状态与数据缓存策略", "面向高并发的消息队列架构", "构建持续阅读与复盘系统",
    "向量数据库索引与召回质量调优", "前端路由切换与状态恢复", "服务端任务调度和幂等保证", "复杂技术主题的阅读方法",
    "多阶段生成流程中的上下文管理", "浏览器渲染性能诊断指南", "分布式事务与最终一致性模型", "阅读笔记的知识组织方式",
    "人工智能工具调用与安全边界", "前端组件库的设计系统实践", "可观测性驱动的后端服务治理", "从论文到工程实践的阅读路径",
    "多租户应用的检索隔离机制", "响应式工作台的交互细节处理", "数据迁移任务的回滚与追踪", "技术文献的筛选和长期归档",
    "大型语言模型问答系统评估方法", "基于事件的界面同步与更新", "数据库查询计划分析与优化", "跨领域知识的关联与迁移",
    "从长标题检查节点省略效果的演示主题", "多模态模型的评测与部署", "前端性能预算与监控实践",
    "后端缓存一致性与失效策略", "阅读清单的长期维护方法", "智能代理的工具编排模式", "前端错误边界与恢复机制",
    "后端服务的容量规划指南",
  ];
  const pages = titles.map((title, index): PublishedWikiPage => {
    const category = categories[index % categories.length];
    return {
      id: `preview-page-${index}`, slug: `preview-topic-${index + 1}`, versionId: `preview-version-${index}`, versionNumber: 1, title,
      body: `该主题的摘要用于检查标签分级、悬停提示和侧栏内容。后续正文内容在真实词条详情页中完整显示。`,
      sources: [{ articleVersionId: `preview-source-${index}`, articleSlug: `preview-article-${index}`, articleTitle: `${title}：关联文章`, summary: `关联文章摘要`, categorySlug: category.slug, categoryName: category.name, tags: ["实践"] }],
      relatedPages: [],
    };
  });
  return pages.map((page, index) => ({
    ...page,
    relatedPages: [...new Set([(index + 1) % pages.length, ...(index === 0 ? [4, 8, 12, 16, 20] : [])])]
      .filter((relatedIndex) => relatedIndex !== index)
      .map((relatedIndex) => ({ slug: pages[relatedIndex].slug, title: pages[relatedIndex].title })),
  }));
}

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "知识图谱",
  description: "按主题浏览已发布 Wiki 页面及其关联关系。",
};

export default async function WikiPage({ searchParams }: { searchParams?: Promise<{ graphPreview?: string; graphPreviewSelected?: string }> }) {
  const params = await searchParams;
  const previewMode = process.env.NODE_ENV === "development" && params?.graphPreview === "25";
  const pages = previewMode ? await previewPages() : await listPublishedWikiPages();
  const initialSelectedSlug = previewMode && pages.some(({ slug }) => slug === params?.graphPreviewSelected) ? params?.graphPreviewSelected : undefined;
  const initialGraph = fitWikiGraphModel(buildWikiGraphModel(pages), 1000, 600);
  return <WikiGraph initialGraph={initialGraph} initialSelectedSlug={initialSelectedSlug} pages={pages} />;
}
