/** Saves text as a file, entirely in the browser: a Blob stands in for a server response. */
export function downloadText(filename: string, text: string, type: string): void {
  downloadBlob(filename, new Blob([text], { type }));
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // The URL keeps the Blob in memory until it is released.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
