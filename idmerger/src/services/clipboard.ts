/** Image files carried by a paste event (screenshots, copied pictures, copied files). */
export function filesFromPaste(data: DataTransfer | null): File[] {
  const files = Array.from(data?.items ?? []).flatMap((i) => (i.kind === 'file' ? [i.getAsFile()] : []));
  return files.filter((f): f is File => !!f);
}

/** Used by the Paste buttons (mainly for touch screens). The browser may ask for permission. */
export async function readClipboardImage(): Promise<File> {
  let items: ClipboardItems;
  try {
    items = await navigator.clipboard.read();
  } catch {
    throw new Error('The browser did not allow clipboard access. Press Ctrl+V (⌘V on Mac) instead, or browse for the file.');
  }
  for (const item of items) {
    const type = item.types.find((t) => t === 'image/png' || t === 'image/jpeg');
    if (type) return new File([await item.getType(type)], `pasted.${type === 'image/png' ? 'png' : 'jpg'}`, { type });
  }
  throw new Error('There is no image on the clipboard. Copy an image first, then paste.');
}
