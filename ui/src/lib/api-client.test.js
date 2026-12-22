// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "./api-client.js";

const respond = (status, body = {}) => new Response(JSON.stringify(body), { status });
let fetched;
let rejected;
let stop;

beforeEach(() => {
  localStorage.clear();
  fetched = vi.fn(async () => respond(401));
  vi.stubGlobal("fetch", fetched);
  rejected = vi.fn();
  stop = apiClient.onRejected(rejected);
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

describe("a refused key", () => {
  it("is removed once, however many requests fail together", async () => {
    apiClient.setToken("old");
    await Promise.allSettled([apiClient.get("/api/a"), apiClient.get("/api/b"), apiClient.post("/api/c", {})]);
    expect(apiClient.getToken()).toBeNull();
    expect(apiClient.wasRejected()).toBe(true);
    expect(rejected).toHaveBeenCalledTimes(1);
  });

  it("answered late, does not end a session with another key", async () => {
    apiClient.setToken("old");
    let answer;
    fetched.mockImplementation(() => new Promise((done) => (answer = done)));
    const request = apiClient.get("/api/a");
    apiClient.setToken("new");
    answer(respond(401));
    await expect(request).rejects.toMatchObject({ status: 401 });
    expect(apiClient.getToken()).toBe("new");
    expect(apiClient.wasRejected()).toBe(false);
    expect(rejected).not.toHaveBeenCalled();
  });

  it("is forgotten on log in and log out", async () => {
    apiClient.setToken("old");
    await apiClient.get("/api/a").catch(() => {});
    apiClient.setToken(null);
    expect(apiClient.wasRejected()).toBe(false);
  });

  it("is not what a 403 means", async () => {
    apiClient.setToken("few");
    fetched.mockImplementation(async () => respond(403, { detail: "Insufficient permissions" }));
    await expect(apiClient.get("/api/a")).rejects.toMatchObject({ status: 403 });
    expect(apiClient.getToken()).toBe("few");
  });
});

it("sends the key that another tab stored", async () => {
  apiClient.setToken("one");
  localStorage.setItem("auth_token", "two");
  fetched.mockImplementation(async () => respond(200));
  await apiClient.get("/api/a");
  expect(fetched.mock.calls[0][1].headers.Authorization).toBe("Bearer two");
});

it.each([
  ["a plain text body", "Internal Server Error"],
  ["JSON with no detail", "{}"],
])("names the status of a failure with %s", async (_, body) => {
  fetched.mockImplementation(async () => new Response(body, { status: 500 }));
  await expect(apiClient.get("/api/a")).rejects.toMatchObject({ message: "HTTP 500", status: 500 });
});
