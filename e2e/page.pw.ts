import { expect, test } from "@playwright/test";
import { Schema } from "effect";

// The page contract that search engines and share cards read. This checks the
// served document, so it fails if a build drops a tag rather than if the
// source file is rearranged.
const DESCRIPTION =
  "Paste an IMDb or TMDB ID or link to find a working free stream link for movies and TV shows. No sign-up, no account.";

const Graph = Schema.Struct({
  "@graph": Schema.Array(Schema.Struct({ "@type": Schema.String })),
});

test("the served page carries its title, canonical and sharing tags", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle("watch — free movie and TV stream links by IMDb or TMDB ID");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", DESCRIPTION);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://watch.maharshi.work/",
  );
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /index/);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    "content",
    "https://watch.maharshi.work/og.png",
  );
  await expect(page.locator('meta[property="og:image:type"]')).toHaveAttribute(
    "content",
    "image/png",
  );
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
    "content",
    "summary_large_image",
  );
  await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
    "content",
    "https://watch.maharshi.work/og.png",
  );

  const graph = await page.locator('script[type="application/ld+json"]').innerText();
  const parsed = Schema.decodeUnknownSync(Graph)(JSON.parse(graph) as unknown);
  const types = parsed["@graph"].map((node) => node["@type"]);
  expect(types).toEqual(expect.arrayContaining(["WebSite", "WebPage", "SoftwareApplication"]));
});
