/** Opens the print dialog once the images in a newly written window have loaded. */
export function printWhenReady(w: Window) {
  const imgs = Array.from(w.document.images);
  let done = false;
  const go = () => { if (!done) { done = true; w.focus(); w.print(); } };
  Promise.all(imgs.map((i) => (i.complete ? Promise.resolve() : new Promise((r) => { i.onload = i.onerror = r; })))).then(go);
  setTimeout(go, 3000);
}
