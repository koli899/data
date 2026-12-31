/**
 * Copies text, and rejects when the browser refuses. Browsers offer `navigator.clipboard` only on https
 * and localhost. Elsewhere this answers the browser's own copy command, which leaves focus where it was.
 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  let done = false;
  const answer = (e: ClipboardEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    e.clipboardData?.setData("text/plain", text);
    done = Boolean(e.clipboardData);
  };
  document.addEventListener("copy", answer, true);
  try { document.execCommand("copy"); } finally { document.removeEventListener("copy", answer, true); }
  if (!done) throw new Error("The browser blocked copying");
}
