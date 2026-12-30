import "server-only";
import { getPublicResumeImageView } from "@/lib/admin-settings/resume-image-service";
import { countPublishedArticles, countPublishedTags } from "@/lib/public-content";
import { countPublishedWikiPages } from "@/lib/wiki/service";

export type AboutPageData = {
  stats: {
    articles: number;
    wikiNodes: number;
    tags: number;
  };
  resumeImage: { src: string; updatedAt: string } | null;
};

export async function getAboutPageData(): Promise<AboutPageData> {
  const [articles, wikiNodes, tags, resumeImage] = await Promise.all([
    countPublishedArticles(),
    countPublishedWikiPages(),
    countPublishedTags(),
    getPublicResumeImageView(),
  ]);
  return {
    stats: { articles, wikiNodes, tags },
    resumeImage,
  };
}
