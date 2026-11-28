export const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

/**
 * Authenticated fetch helper for Sapi backend endpoints.
 * Only notifies the app of session expiration when the server explicitly
 * returns HTTP 401; network timeouts and 502/503 Render cold-start responses
 * keep the stored session intact.
 */
export async function authFetch(
  pathOrUrl: string,
  init: RequestInit = {}
): Promise<Response> {
  const url = pathOrUrl.startsWith("http")
    ? pathOrUrl
    : `${API_BASE}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;

  const headers = new Headers(init.headers);
  if (typeof window !== "undefined" && !headers.has("Authorization")) {
    const token = localStorage.getItem("sapi_auth_token");
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }

  const res = await fetch(url, {
    ...init,
    headers,
    cache: init.cache ?? "no-store",
  });

  if (res.status === 401 && typeof window !== "undefined") {
    const isDemo = localStorage.getItem("sapi_demo_mode") === "true";
    if (!isDemo) {
      window.dispatchEvent(new Event("sapi_unauthorized"));
    }
  }

  return res;
}
