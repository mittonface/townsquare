const escapeHtml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/**
 * Turn night reminder text into safe HTML for v-html. The input is escaped
 * first, so the only markup in the output is what this function adds:
 * *text* becomes <b>text</b> and :reminder: becomes a reminder token icon.
 */
export default function formatNightReminder(text: unknown): string {
  if (text === undefined || text === null) return "";
  return escapeHtml(String(text))
    .replace(/\*(.*?)\*/g, "<b>$1</b>")
    .replace(/:reminder:/g, '<i class="reminder-token"></i>');
}
