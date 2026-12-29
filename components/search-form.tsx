"use client";

import { Search, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useRef, useState, type ReactNode } from "react";

const SearchDraftContext = createContext<{ draft: string; setDraft: (draft: string) => void; setRouteDraft: (draft: string, query: string) => void } | null>(null);

export function SearchDraftProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const query = pathname === "/search" ? params.get("q") ?? "" : "";
  const [draftState, setDraftState] = useState({ pathname, query, value: query });
  const draft = draftState.pathname === pathname && draftState.query === query ? draftState.value : query;
  const setDraft = (value: string) => setDraftState({ pathname, query, value });
  const setRouteDraft = (value: string, routeQuery: string) => setDraftState({ pathname: "/search", query: routeQuery, value });

  return <SearchDraftContext.Provider value={{ draft, setDraft, setRouteDraft }}>{children}</SearchDraftContext.Provider>;
}

export function SearchForm({ id = "site-search" }: { id?: string }) {
  const searchDraft = useContext(SearchDraftContext);
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  if (!searchDraft) throw new Error("SearchForm requires SearchDraftProvider");
  const { draft, setDraft, setRouteDraft } = searchDraft;

  function clearSearch() {
    setRouteDraft("", "");
    router.push("/search");
    input.current?.focus();
  }

  return (
    <form action="/search" className="search-form" role="search" onSubmit={(event) => {
      event.preventDefault();
      const query = draft.trim();
      setRouteDraft(query, query);
      router.push(query ? "/search?" + new URLSearchParams({ q: query }) : "/search");
    }}>
      <label className="sr-only" htmlFor={id}>搜索文章</label>
      <Search aria-hidden="true" className="search-form-icon" size={17} strokeWidth={1.8} />
      <input
        autoComplete="off"
        id={id}
        name="q"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          clearSearch();
        }}
        placeholder="输入标题或正文关键词"
        ref={input}
        type="search"
        value={draft}
      />
      {draft ? (
        <button aria-label="清空关键词" onClick={clearSearch} title="清空关键词" type="button">
          <X aria-hidden="true" size={15} />
        </button>
      ) : null}
      <button aria-label="搜索" title="搜索文章" type="submit">
        <Search aria-hidden="true" size={17} />
      </button>
    </form>
  );
}
