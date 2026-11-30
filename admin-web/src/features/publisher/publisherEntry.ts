/** Author sessions have their own full-page entry so editorial tokens/cache are never reused. */
export function isAuthorEntry(pathname: string, basePath: string): boolean {
  const base = basePath.replace(/\/$/, "");
  return pathname.replace(/\/$/, "") === `${base}/author`;
}

export function authorPortalUrl(publicAppUrl: string): string {
  return new URL("/admin/author", publicAppUrl).href;
}
