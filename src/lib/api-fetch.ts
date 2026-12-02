"use client";

import { toast } from "sonner";

interface ClerkWindow {
  Clerk?: {
    loaded?: boolean;
    session?: {
      getToken: (opts?: { skipCache?: boolean }) => Promise<string | null>;
    };
  };
}

/**
 * A freshly-minted Clerk session token, or null when signed out.
 *
 * Waits for the Clerk script to finish initializing first — pages fetch in
 * mount effects, which on a hard load race Clerk's async bootstrap, and a
 * token read before it lands sends the request unauthenticated. Bounded so a
 * broken Clerk script degrades to an anonymous request instead of hanging.
 *
 * `getToken()` returns the cached token and transparently refreshes it when it
 * is close to expiring, so calling this per request is the point — not waste.
 *
 * `skipCache` forces a new token from Clerk. Browsers that freeze background
 * tabs (Edge "sleeping tabs", Chrome memory saver) stop Clerk's refresh timer,
 * so a tab that wakes up can hand out a token that has already expired.
 */
export async function getSessionToken(
  opts: { skipCache?: boolean } = {},
): Promise<string | null> {
  if (typeof window === "undefined") return null;

  const w = window as unknown as ClerkWindow;
  const deadline = Date.now() + 10_000;
  while (!w.Clerk?.loaded && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  return (
    (await w.Clerk?.session?.getToken(
      opts.skipCache ? { skipCache: true } : undefined,
    )) ?? null
  );
}

// Several calls can fail together (e.g. Send All fires one request per draft).
// One toast for the burst, not one per request.
const TOAST_COOLDOWN_MS = 10_000;
let lastExpiryToast = 0;

function reportExpiredSession() {
  const now = Date.now();
  if (now - lastExpiryToast < TOAST_COOLDOWN_MS) return;
  lastExpiryToast = now;

  toast.error("Your session expired", {
    description: "Sign in again to continue. Nothing was lost.",
    action: {
      label: "Sign in",
      onClick: () => {
        window.location.href = "/login";
      },
    },
  });
}

/**
 * Drop-in `fetch` for this app's own /api routes.
 *
 * Clerk's `__session` cookie is short-lived and stops refreshing while a tab is
 * backgrounded, so a cookie-only request from a long-open tab gets rejected by
 * `auth.protect()` before the route ever runs. Clerk accepts a Bearer token as
 * readily as the cookie, so attaching a fresh one keeps a stale tab working.
 *
 * A 401 that survives that is a genuinely dead session: surface it once, rather
 * than letting callers render it as "3 failed to send".
 *
 * Returns the `Response` unchanged, so `res.ok` / `res.json()` callers are
 * unaffected.
 */
export async function apiFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  const send = (token: string | null) => {
    const headers = new Headers(init.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return fetch(input, { ...init, headers });
  };

  const token = await getSessionToken();
  let res = await send(token);
  // The cached token itself can be stale after the browser froze the tab;
  // one retry with a token minted now before calling the session dead.
  if (res.status === 401 && token) {
    const fresh = await getSessionToken({ skipCache: true });
    if (fresh && fresh !== token) res = await send(fresh);
  }
  if (res.status === 401) reportExpiredSession();

  return res;
}
