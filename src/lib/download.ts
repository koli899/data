export const downloadText = (filename: string, text: string, type = "text/plain;charset=utf-8") => downloadBlob(filename, new Blob([text], { type }));
export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const safeName = (name: string) => name.replace(/[^\w.-]+/g, "_").slice(0, 80) || "export";
