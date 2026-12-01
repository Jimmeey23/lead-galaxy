/**
 * Downloads the given element as a multi-page A4 PDF.
 * Uses html-to-image (browser-rendered, so modern CSS like oklch works) + jsPDF.
 * Elements marked `.no-print` are excluded.
 */
export async function downloadElementAsPdf(el: HTMLElement, filename: string): Promise<void> {
  const [{ toPng }, { jsPDF }] = await Promise.all([import("html-to-image"), import("jspdf")]);
  const bg = getComputedStyle(document.body).backgroundColor || "#ffffff";
  const width = el.scrollWidth;
  const height = el.scrollHeight;
  const dataUrl = await toPng(el, {
    pixelRatio: 2,
    backgroundColor: bg,
    width,
    height,
    cacheBust: true,
    filter: (node) => !(node instanceof HTMLElement && node.classList.contains("no-print")),
  });

  const img = new Image();
  img.src = dataUrl;
  await img.decode();

  const pdf = new jsPDF({ orientation: width > height ? "landscape" : "portrait", unit: "pt", format: "a4" });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const imgH = (img.height * pageW) / img.width;
  let offset = 0;
  pdf.addImage(dataUrl, "PNG", 0, 0, pageW, imgH);
  while (imgH - offset > pageH) {
    offset += pageH;
    pdf.addPage();
    pdf.addImage(dataUrl, "PNG", 0, -offset, pageW, imgH);
  }
  pdf.save(filename.endsWith(".pdf") ? filename : `${filename}.pdf`);
}
