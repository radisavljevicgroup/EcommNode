// Prints a PDF through the page's own print dialog. Asking the browser's
// PDF viewer to print (iframe.contentWindow.print()) silently does nothing
// in some browsers, so each page is drawn as an image and printed as an
// ordinary document, at its original size.
const DPI = 300;
const POINTS_PER_INCH = 72;

// pdf.js is large, so it is loaded on the first print only. Its worker is
// kept for the next ones: starting a new one can take seconds.
let loading;
function loadPdfjs() {
  loading ||= Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?worker"),
  ])
    .then(([pdfjs, { default: PdfWorker }]) => ({
      pdfjs,
      worker: pdfjs.PDFWorker.create({ port: new PdfWorker() }),
    }))
    .catch((err) => {
      loading = undefined;
      throw err;
    });
  return loading;
}

async function renderPages(url) {
  const { pdfjs, worker } = await loadPdfjs();
  const data = await (await fetch(url)).arrayBuffer();
  const task = pdfjs.getDocument({ data, worker });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: DPI / POINTS_PER_INCH });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, intent: "print" }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Ne mogu da pripremim stranu za štampu.");
      pages.push({ src: URL.createObjectURL(blob), width: size.width, height: size.height });
    }
    return pages;
  } finally {
    task.destroy();
  }
}

export async function printPdf(url) {
  const pages = await renderPages(url);
  const { width, height } = pages[0];
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow.document;
  doc.open();
  // A page a hair shorter than the paper: rounding must not spill onto an
  // extra blank sheet.
  doc.write(`<!doctype html><title>Adresnice</title><style>
    @page { size: ${width}pt ${height}pt; margin: 0; }
    body { margin: 0; }
    div { height: ${height - 1}pt; overflow: hidden; break-after: page; }
    div:last-child { break-after: auto; }
    img { display: block; width: ${width}pt; height: ${height}pt; }
  </style>${pages.map((p) => `<div><img src="${p.src}"></div>`).join("")}`);
  doc.close();
  await Promise.all([...doc.images].map((img) => img.decode()));

  const cleanup = () => {
    iframe.remove();
    pages.forEach((p) => URL.revokeObjectURL(p.src));
  };
  iframe.contentWindow.onafterprint = () => setTimeout(cleanup, 500);
  iframe.contentWindow.focus();
  iframe.contentWindow.print();
}
