export const json = (d, s = 200, h = {}) =>
  new Response(JSON.stringify(d), {
    status: s,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      "Strict-Transport-Security": "max-age=31536000",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      ...h,
    },
  });

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function acceptsApiOrigin(request, url, authorization) {
  if (!WRITE_METHODS.has(request.method)) return true;
  const origin = request.headers.get("Origin");
  // Les clients Bearer sans origine passent uniquement par l’authentification par clé.
  return origin === url.origin || (origin === null && authorization !== null);
}
