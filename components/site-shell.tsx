import Link from "next/link";
import Image from "next/image";
import { SearchDraftProvider, SearchForm } from "@/components/search-form";
import { SiteNavigation } from "@/components/site-navigation";
import { BackToTop } from "@/components/back-to-top";
import { getCurrentSession, publicAuthEnabled } from "@/lib/auth/service";

export async function SiteShell({ children }: { children: React.ReactNode }) {
  const session = await getCurrentSession();
  const currentYear = new Date().getFullYear();
  const copyrightYears = currentYear > 2026 ? `2026–${currentYear}` : "2026";
  return (
    <SearchDraftProvider><div className="site-frame">
      <div className="main-column">
        <header className="topbar">
          <Link aria-label="Wikilog 首页" className="brand" href="/">
            <span className="brand-mark"><Image alt="" className="brand-logo" height={32} priority src="/logo.png" width={32} /></span>
            <span className="brand-word">wikilog<span>.</span></span>
          </Link>
          <SiteNavigation accountAvailable={publicAuthEnabled} session={session} />
          <div className="topbar-actions">
            <SearchForm id="top-search" />
          </div>
        </header>
        <main className="main-content">{children}</main>
        <footer className="site-footer">
          <span>© {copyrightYears} wikilog · serena</span>
          <span>写给未来的技术备忘</span>
          <span className="site-footer-links">
            <a href="https://github.com/jingxiebumin" rel="noreferrer" target="_blank">GitHub ↗</a>
            <Link href="/about">关于</Link>
          </span>
        </footer>
        <BackToTop />
      </div>
    </div></SearchDraftProvider>
  );
}
