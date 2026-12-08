/** Integrate tab: copies the SDK snippet. */
export function mountIntegrate(): void {
  const btn = document.getElementById("copySnippet");
  const code = document.getElementById("snippet");
  if (!btn || !code) return;
  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code.textContent ?? "");
      btn.textContent = "Copied";
    } catch {
      btn.textContent = "Select and copy";
    }
    setTimeout(() => (btn.textContent = "Copy"), 1600);
  });
}
