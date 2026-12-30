// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminSettingsManager } from "@/components/admin-settings-manager";
import { toast } from "@/components/toast";

vi.mock("@/components/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const settings = {
  enabled: true, defaultThinkingMode: "disabled" as const, diagnosticLoggingEnabled: true,
  dailySuccessLimit: 5, questionMaxChars: 2000, requestTimeoutSeconds: 60,
  wikiMaxPages: 3, articleFallbackMaxSources: 5, wikiPageMaxChars: 4000, articleExcerptMaxChars: 1600,
  articleFullTextMaxChars: 12000, articleTotalContextMaxChars: 24000, inputContextMaxTokens: 28000, historyMaxTurns: 6, historyMaxChars: 8000,
  defaultModelId: "deepseek-chat", models: ["deepseek-chat", "deepseek-reasoner"],
  apiKeyConfigured: true, modelAllowlistValid: true, dataPolicyVerified: false, databaseAvailable: true,
  available: false, disabledReason: "DeepSeek 数据政策尚未核验。",
};
const show = (overrides = {}, initialResumeImage: { src: string; updatedAt: string } | null = null) => render(createElement(AdminSettingsManager, {
  initialTaxonomy: { categories: [], tags: [] }, initialQaSettings: { ...settings, ...overrides }, initialResumeImage,
}));
const rowValue = (name: string) => screen.getByText(name, { selector: "dt" }).parentElement?.querySelector("dd")?.textContent;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("系统设置基本设置", () => {
  it("将基本设置排在首位，默认思考关闭，并分别展示所有安全门槛和最终状态", () => {
    show();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["基本设置", "AI 问答设置", "文章分类", "文章标签"]);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect((screen.getByRole("checkbox", { name: "默认思考模式" }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("checkbox", { name: "AI 诊断日志" }) as HTMLInputElement).checked).toBe(true);
    expect(rowValue("API Key")).toBe("已配置");
    expect(rowValue("模型 allowlist")).toBe("有效");
    expect(rowValue("DeepSeek 数据政策")).toBe("未核验");
    expect(rowValue("数据库")).toBe("可用");
    expect(rowValue("数据库问答开关")).toBe("开启");
    expect(rowValue("问答最终可用状态")).toBe("安全关闭");
    expect(rowValue("安全关闭原因")).toBe(settings.disabledReason);
    expect(screen.queryByLabelText(/API Key/)).toBeNull();
  });

  it("保存两项基本设置到服务端，以保存结果更新摘要，并在刷新后读取持久化值", async () => {
    const saved = { ...settings, defaultThinkingMode: "enabled", diagnosticLoggingEnabled: false };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(saved));
    vi.stubGlobal("fetch", fetchMock);
    const view = show();
    fireEvent.click(screen.getByRole("checkbox", { name: "默认思考模式" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "AI 诊断日志" }));
    fireEvent.click(screen.getByRole("button", { name: "保存基本设置" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("基本设置已保存。"));
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/qa/settings", expect.objectContaining({
      method: "PATCH", body: JSON.stringify({ defaultThinkingMode: "enabled", diagnosticLoggingEnabled: "false" }),
    }));
    expect(rowValue("默认思考模式")).toBe("开启");
    expect(rowValue("AI 诊断日志")).toBe("关闭");
    view.unmount();
    show(saved);
    expect((screen.getByRole("checkbox", { name: "默认思考模式" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "AI 诊断日志" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "刷新运行状态" }));
    await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith("/api/admin/qa/settings", expect.objectContaining({ method: "GET" })));
  });

  it("数据库故障时展示安全关闭原因，禁止保存但允许刷新恢复", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(Response.json(settings)));
    show({ databaseAvailable: false, diagnosticLoggingEnabled: false, disabledReason: "数据库不可用。" });
    expect(rowValue("数据库")).toBe("不可用");
    expect(rowValue("安全关闭原因")).toBe("数据库不可用。");
    expect((screen.getByRole("button", { name: "保存基本设置" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "刷新运行状态" }));
    await waitFor(() => expect(rowValue("数据库")).toBe("可用"));
    expect((screen.getByRole("checkbox", { name: "AI 诊断日志" }) as HTMLInputElement).checked).toBe(true);
  });

  it("保存失败保留当前值，显示服务端安全提示", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: "问答配置暂时不可用。" }, { status: 503 })));
    show();
    fireEvent.click(screen.getByRole("checkbox", { name: "AI 诊断日志" }));
    fireEvent.click(screen.getByRole("button", { name: "保存基本设置" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("问答配置暂时不可用。"));
    expect(rowValue("AI 诊断日志")).toBe("开启");
    expect((screen.getByRole("checkbox", { name: "AI 诊断日志" }) as HTMLInputElement).checked).toBe(false);
  });

  it("问答设置保留原有业务限制并展示新增原文和整体输入预算", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...settings, dailySuccessLimit: 7 }));
    vi.stubGlobal("fetch", fetchMock);
    show();
    fireEvent.click(screen.getByRole("tab", { name: "AI 问答设置" }));
    expect((screen.getByRole("checkbox", { name: "数据库问答开关" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getAllByRole("spinbutton")).toHaveLength(12);
    expect(screen.queryByLabelText("回答最大字符数")).toBeNull();
    expect(screen.getByRole("spinbutton", { name: "输入估算 token 上限" })).toBeTruthy();
    expect(screen.getByRole("spinbutton", { name: "历史问答轮数上限" })).toBeTruthy();
    expect(screen.getByText(/回答没有固定业务字符上限/).textContent).toContain("供应商输出预算和上下文窗口仍有自然限制");
    expect((screen.getByRole("spinbutton", { name: "问题最大字符数" }) as HTMLInputElement).max).toBe("10000");
    fireEvent.change(screen.getByRole("spinbutton", { name: "每日成功回答上限" }), { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: "保存 AI 问答设置" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("AI 问答配置已保存。"));
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toEqual({ enabled: "true", defaultModelId: "deepseek-chat", dailySuccessLimit: "7", questionMaxChars: "2000", requestTimeoutSeconds: "60", wikiMaxPages: "3", articleFallbackMaxSources: "5", wikiPageMaxChars: "4000", articleExcerptMaxChars: "1600", articleFullTextMaxChars: "12000", articleTotalContextMaxChars: "24000", inputContextMaxTokens: "28000", historyMaxTurns: "6", historyMaxChars: "8000" });
  });

  it("重置后基本设置同步回到安全默认值", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...settings, enabled: false }));
    vi.stubGlobal("fetch", fetchMock);
    show({ defaultThinkingMode: "enabled", diagnosticLoggingEnabled: false });
    fireEvent.click(screen.getByRole("tab", { name: "AI 问答设置" }));
    fireEvent.click(screen.getByRole("button", { name: "重置为安全默认值" }));
    fireEvent.click(await screen.findByRole("button", { name: "确认重置" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("AI 问答配置已重置为安全默认值。"));
    fireEvent.click(screen.getByRole("tab", { name: "基本设置" }));
    expect((screen.getByRole("checkbox", { name: "默认思考模式" }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("checkbox", { name: "AI 诊断日志" }) as HTMLInputElement).checked).toBe(true);
  });

  it("在基本设置中上传简历图片后展示预览、更新时间和替换删除操作", async () => {
    const image = { src: "/api/article-images/resume-1798596000000-a1b2c3d4.png", updatedAt: "2026-12-30T08:00:00.000Z" };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ image }));
    vi.stubGlobal("fetch", fetchMock);
    show();

    expect(screen.getByRole("heading", { name: "简历图片" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "上传简历图片" })).toBeTruthy();
    expect(screen.queryByAltText("当前简历图片")).toBeNull();
    fireEvent.change(screen.getByLabelText("选择简历图片文件"), {
      target: { files: [new File([new Uint8Array([137, 80, 78, 71])], "private-resume.png", { type: "image/png" })] },
    });

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("简历图片已上传。"));
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/resume-image", expect.objectContaining({ method: "POST", body: expect.any(FormData) }));
    expect(screen.getByAltText("当前简历图片").getAttribute("src")).toContain(image.src);
    expect(screen.getByText(/更新时间/).querySelector("time")?.getAttribute("dateTime")).toBe(image.updatedAt);
    expect(screen.getByRole("button", { name: "替换" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "删除" })).toBeTruthy();
  });

  it("替换失败时保留旧预览，确认删除后回到未上传状态", async () => {
    const image = { src: "/api/article-images/resume-1798596000000-a1b2c3d4.png", updatedAt: "2026-12-30T08:00:00.000Z" };
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: "简历图片上传失败。" }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ image: null }));
    vi.stubGlobal("fetch", fetchMock);
    show({}, image);

    fireEvent.change(screen.getByLabelText("选择简历图片文件"), {
      target: { files: [new File([new Uint8Array([137, 80, 78, 71])], "replacement.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("简历图片上传失败。"));
    expect(screen.getByAltText("当前简历图片").getAttribute("src")).toContain(image.src);

    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    fireEvent.click(await screen.findByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("简历图片已删除。"));
    expect(fetchMock).toHaveBeenLastCalledWith("/api/admin/resume-image", expect.objectContaining({ method: "DELETE" }));
    expect(screen.queryByAltText("当前简历图片")).toBeNull();
    expect(screen.getByRole("button", { name: "上传简历图片" })).toBeTruthy();
  });
});
