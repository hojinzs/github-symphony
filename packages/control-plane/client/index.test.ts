import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

it("declares a dashboard favicon that Vite can bundle", async () => {
  const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
  const icon = html.match(/<link\s+rel="icon"[^>]*href="([^"]+\.svg)"/);
  expect(icon).not.toBeNull();
  const svg = await readFile(new URL(icon![1], import.meta.url), "utf8");
  expect(svg).toContain("<svg");
});
