"use client";

import { useEffect } from "react";
import { useAuth } from "@clerk/nextjs";

const AUTH_PAGES = ["/login", "/signup"];

/**
 * Where a signed-in visitor of /login or /signup should go: the page's
 * `redirect_url` when it points back into this app, otherwise "/".
 *
 * Only same-origin targets are honoured (an open redirect would let any link
 * bounce a signed-in user to another site), and the auth pages themselves are
 * refused so a stale redirect can never loop.
 */
export function safeRedirectTarget(
  raw: string | null | undefined,
  origin: string,
): string {
  if (!raw) return "/";
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return "/";
  }
  if (url.origin !== origin) return "/";
  if (
    AUTH_PAGES.some(
      (p) => url.pathname === p || url.pathname.startsWith(`${p}/`),
    )
  ) {
    return "/";
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Sends an already-signed-in browser back where it came from.
 *
 * A full page load from a tab the browser froze in the background (Edge
 * sleeping tabs, Chrome memory saver) can reach the server with an expired
 * `__session` cookie. The middleware then redirects to /login, where Clerk's
 * script restores the session in the browser, but `<SignIn />` renders nothing
 * for a signed-in user and the page stays blank. Once Clerk reports a session,
 * this does a full navigation back, so the request carries the fresh cookie.
 */
export function SignedInRedirect() {
  const { isLoaded, isSignedIn } = useAuth();

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const params = new URLSearchParams(window.location.search);
    const target = safeRedirectTarget(
      params.get("redirect_url") ?? params.get("redirect_to"),
      window.location.origin,
    );
    window.location.replace(target);
  }, [isLoaded, isSignedIn]);

  return null;
}
