import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { expect, it } from "vitest";
import nextConfig from "@/next.config";

it("permanently redirects a legacy tag address to the tag query parameter", async () => {
  const response = await unstable_getResponseFromNextConfig({
    nextConfig,
    url: "http://localhost/tags/programmer",
  });

  expect(response.status).toBe(308);
  expect(response.headers.get("location")).toBe("http://localhost/tags?tag=programmer");
});
