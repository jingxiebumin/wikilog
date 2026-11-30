import type { Metadata } from "next";
import { SiteShell } from "@/components/site-shell";
import { PelicanBackground } from "@/components/PelicanBackground";
import { ToastProvider } from "@/components/toast";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "wikilog · 技术手记",
    template: "%s · wikilog",
  },
  description: "关于工程实践、数据检索与系统设计的个人技术手记。",
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>
        <PelicanBackground opacity={0.42} fixed={true} />
        <ToastProvider><SiteShell>{children}</SiteShell></ToastProvider>
      </body>
    </html>
  );
}
