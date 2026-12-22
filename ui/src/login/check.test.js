// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { checkKey } from "./check.js";

const answer = (status) => vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status })));
afterEach(() => vi.unstubAllGlobals());

it("trims a pasted key, sends it in a header and stores nothing", async () => {
  localStorage.clear();
  answer(200);
  await expect(checkKey("  abc-123\r\n")).resolves.toBe("abc-123");
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe("/api/environments");
  expect(options.headers.Authorization).toBe("Bearer abc-123");
  expect(localStorage.length).toBe(0);
});

it.each(["", "  \n"])("asks for a key when there is none", async (typed) => {
  answer(200);
  await expect(checkKey(typed)).rejects.toThrow("Enter your API key.");
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["two words", "“quoted”"])("refuses %s without asking", async (typed) => {
  answer(200);
  await expect(checkKey(typed)).rejects.toThrow("did not accept that key");
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  [401, "Seedpod did not accept that key. Check it and try again."],
  [500, "Seedpod could not check the key (HTTP 500). Try again."],
  [502, "Seedpod could not check the key (HTTP 502). Try again."],
])("tells a %i apart", async (status, message) => {
  answer(status);
  await expect(checkKey("abc")).rejects.toThrow(message);
});

it("tells apart no answer", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
  await expect(checkKey("abc")).rejects.toThrow("Seedpod did not answer.");
});
