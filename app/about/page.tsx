import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Code2, FileText, Mail, MoveDownRight } from "lucide-react";
import { getAboutPageData } from "@/lib/about-page";

export const metadata: Metadata = { title: "关于作者" };
export const dynamic = "force-dynamic";

const techStack = [
  "Vue 3",
  "React",
  "Next.js",
  "TypeScript",
  "Node.js",
  "PostgreSQL",
  "Docker",
  "Linux",
  "ECharts",
  "RAG / AI 应用",
];

export default async function AboutPage() {
  const email = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim() || "1011907075@qq.com";
  const { stats, resumeImage } = await getAboutPageData();

  return (
    <div className="page about-page">
      <div className="page-heading about-heading">
        <p className="eyebrow"><span className="eyebrow-mark" /> 关于 / ABOUT</p>
        <h1>写下过程，<br /><em>再回头看答案。</em></h1>
      </div>
      <div className="about-content-card rounded-2xl border border-white/65 bg-white p-8 shadow-sm md:px-12 md:py-10">
        <div className="about-layout">
          <div className="about-person">
            <div className="about-monogram" aria-hidden="true">
              <span>W</span><MoveDownRight size={24} strokeWidth={1.4} />
              <div className="monogram-caption"><span>WIKILOG</span><span>EST. 2026</span></div>
            </div>
            <p className="about-lead">前端开发工程师，日常负责多个项目的前端开发，也做数据库、打包上线和 Linux 运维。最近在往 Agent 开发与全栈方向深入，这个站记录的就是这个过程。</p>

            <div className="contact-block">
              <span className="contact-label">联系</span>
              <a href={`mailto:${email}`}><Mail aria-hidden="true" size={17} />{email}</a>
              <a href="https://github.com/jingxiebumin" rel="noopener noreferrer" target="_blank">
                <Code2 aria-hidden="true" size={17} />GitHub<ArrowUpRight aria-hidden="true" size={15} />
              </a>
              {resumeImage ? (
                <a className="resume-link" href={resumeImage.src} rel="noopener noreferrer" target="_blank">
                  <FileText aria-hidden="true" size={17} />查看简历<ArrowUpRight aria-hidden="true" size={15} />
                </a>
              ) : null}
            </div>
          </div>

          <div className="about-copy">
            <section className="about-section" aria-labelledby="about-site-heading">
              <h2 className="about-section-title" id="about-site-heading">这个站</h2>
              <ul className="about-link-list">
                <li>
                  <Link href="/">
                    <span><strong>技术手记：</strong>工程实践、数据与检索、系统设计的过程记录</span>
                    <ArrowUpRight aria-hidden="true" size={16} />
                  </Link>
                </li>
                <li>
                  <Link href="/wiki">
                    <span><strong>知识图谱：</strong>把文章沉淀成主题节点，看它们之间怎么连接</span>
                    <ArrowUpRight aria-hidden="true" size={16} />
                  </Link>
                </li>
                <li>
                  <span className="about-link-static"><strong>AI 问答：</strong>基于站内文章检索回答，带引用来源</span>
                </li>
              </ul>
            </section>

            <section className="about-section" aria-labelledby="about-stack-heading">
              <h2 className="about-section-title" id="about-stack-heading">本站技术栈</h2>
              <div className="about-stack" aria-label="技术栈">
                {techStack.map((technology) => <span key={technology}>{technology}</span>)}
              </div>
            </section>

            <section className="about-section" aria-labelledby="about-decisions-heading">
              <h2 className="about-section-title" id="about-decisions-heading">几个关键决策</h2>
              <ul className="about-decisions">
                <li><strong>Markdown 保真：</strong>文章渲染尽量还原原文结构，代码块、标题层级、图片都不丢。</li>
                <li><strong>知识图谱分级：</strong>节点按连接度分级，桥接主题突出显示，避免一团乱麻。</li>
                <li><strong>问答带引用：</strong>AI 回答只基于站内检索结果并标注来源，查不到就明说，不编造。</li>
              </ul>
            </section>

            <p className="about-stats">文章 {stats.articles} 篇 · Wiki 节点 {stats.wikiNodes} 个 · 标签 {stats.tags} 个</p>
          </div>
        </div>
      </div>
    </div>
  );
}
