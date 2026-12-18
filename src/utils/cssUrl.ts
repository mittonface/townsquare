/**
 * Build a CSS url("...") value for a possibly user-supplied URL. The value is
 * always quoted, and quotes, backslashes and newlines are escaped so it cannot
 * break out of url() and inject other CSS.
 */
export default function cssUrl(url: unknown): string {
  if (!url) return "none";
  const escaped = String(url)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\n\r\f]/g, (c) => "\\" + c.charCodeAt(0).toString(16) + " ");
  return `url("${escaped}")`;
}
