import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { toast } from "sonner";
import { apiFetch } from "@/lib/api-fetch";

// A browser that freezes a background tab (Edge sleeping tabs) stops Clerk's
// refresh timer, so the cached token can already be expired when the tab
// wakes. apiFetch must retry once with a freshly minted token before it
// reports the session as dead.
function stubClerk() {
  const getToken = vi.fn(async (opts?: { skipCache?: boolean }) =>
    opts?.skipCache ? "fresh" : "stale",
  );
  vi.stubGlobal("window", { Clerk: { loaded: true, session: { getToken } } });
  return getToken;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("apiFetch token retry", () => {
  it("retries a 401 once with a fresh token", async () => {
    const getToken = stubClerk();
    const fetchMock = vi.fn(async (_input: string, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get("Authorization");
      return new Response(null, {
        status: auth === "Bearer fresh" ? 200 : 401,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await apiFetch("/api/x");

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getToken).toHaveBeenLastCalledWith({ skipCache: true });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("reports the session once the fresh token is refused too", async () => {
    stubClerk();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 401 })),
    );

    const res = await apiFetch("/api/x");

    expect(res.status).toBe(401);
    expect(toast.error).toHaveBeenCalledTimes(1);
  });
});
