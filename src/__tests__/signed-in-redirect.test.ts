import { describe, expect, it } from "vitest";

import { safeRedirectTarget } from "@/components/auth/signed-in-redirect";

const ORIGIN = "http://localhost:3100";

describe("safeRedirectTarget", () => {
  it("returns the redirect_url path when it points back into the app", () => {
    expect(
      safeRedirectTarget("http://localhost:3100/campaigns?tab=1#top", ORIGIN),
    ).toBe("/campaigns?tab=1#top");
    expect(safeRedirectTarget("/outreach/review?sequence=abc", ORIGIN)).toBe(
      "/outreach/review?sequence=abc",
    );
  });

  it("falls back to / when there is nothing to go back to", () => {
    expect(safeRedirectTarget(null, ORIGIN)).toBe("/");
    expect(safeRedirectTarget("", ORIGIN)).toBe("/");
  });

  it("refuses other origins, so it cannot be used as an open redirect", () => {
    expect(safeRedirectTarget("https://evil.example/phish", ORIGIN)).toBe("/");
    expect(safeRedirectTarget("//evil.example/phish", ORIGIN)).toBe("/");
    expect(safeRedirectTarget("http://localhost:3000/campaigns", ORIGIN)).toBe(
      "/",
    );
  });

  it("refuses the auth pages, so a stale redirect cannot loop", () => {
    expect(safeRedirectTarget("http://localhost:3100/login", ORIGIN)).toBe("/");
    expect(safeRedirectTarget("/login?redirect_url=%2Fcampaigns", ORIGIN)).toBe(
      "/",
    );
    expect(safeRedirectTarget("/signup/verify", ORIGIN)).toBe("/");
    expect(safeRedirectTarget("/loginx", ORIGIN)).toBe("/loginx");
  });
});
