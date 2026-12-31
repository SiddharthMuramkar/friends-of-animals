import { expect, it, vi } from "vitest";

import { parallelWebSearch } from "./assistant-web-search-parallel";

const signal = () => new AbortController().signal;

function answering(body: unknown, status = 200) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json(body, { status })
  );
  return { fetch, web: parallelWebSearch({ apiKey: "synthetic", fetch }) };
}

const page = (over: object) => ({
  url: "https://vet.example/a",
  title: "A",
  publish_date: null,
  excerpts: ["One.", "Two."],
  ...over,
});

it("asks the European endpoint for a basic search of the query alone", async () => {
  const { fetch, web } = answering({ search_id: "s", results: [] });
  expect(await web.search("kite string birds", signal())).toEqual([]);

  expect(fetch).toHaveBeenCalledTimes(1);
  const request = new Request(...fetch.mock.calls[0]!);
  expect(new URL(request.url).origin).toBe("https://eu.parallel.ai");
  expect(await request.json()).toMatchObject({
    search_queries: ["kite string birds"],
    mode: "basic",
  });
});

it("keeps https pages, short, with their year when they give one", async () => {
  const { web } = answering({
    search_id: "s",
    results: [
      page({ publish_date: "2026-03-01", excerpts: ["x".repeat(5000)] }),
      page({ url: "http://plain.example/b" }),
      page({ url: "javascript:alert(1)" }),
      page({ url: "not a url" }),
      page({ url: "https://vet.example/c", title: null }),
    ],
  });
  expect(await web.search("birds", signal())).toEqual([
    {
      url: "https://vet.example/a",
      title: "A",
      year: 2026,
      excerpt: "x".repeat(700),
    },
    {
      url: "https://vet.example/c",
      title: "vet.example",
      year: null,
      excerpt: "One. Two.",
    },
  ]);
});

it("fails once, without trying again", async () => {
  const { fetch, web } = answering({ error: { message: "no" } }, 500);
  await expect(web.search("birds", signal())).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
});
