import * as pdfjsLib from 'pdfjs-dist';
import { PDFDocument } from 'pdf-lib';

export type PdfCompressionPreset = 'light' | 'balanced' | 'extreme';

export type PdfCompressionProgress = {
  page: number;
  totalPages: number;
};

export type PdfCompressionResult = {
  bytes: Uint8Array;
  originalBytes: number;
  compressedBytes: number;
  pageCount: number;
  ratioPercent: number;
  wasLarger: boolean;
};

const PRESET_CONFIG: Record<PdfCompressionPreset, { dpi: number; jpegQuality: number }> = {
  light: { dpi: 150, jpegQuality: 0.82 },
  balanced: { dpi: 115, jpegQuality: 0.68 },
  extreme: { dpi: 82, jpegQuality: 0.5 },
};

let workerConfigured = false;

function ensurePdfWorker(): void {
  if (workerConfigured) return;
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
  workerConfigured = true;
}

export async function compressPdfInBrowser(
  fileBuffer: ArrayBuffer,
  preset: PdfCompressionPreset,
  onProgress?: (progress: PdfCompressionProgress) => void,
): Promise<PdfCompressionResult> {
  ensurePdfWorker();
  const originalBytes = fileBuffer.byteLength;
  const { dpi, jpegQuality } = PRESET_CONFIG[preset];
  const renderScale = dpi / 72;

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(fileBuffer) });
  const sourcePdf = await loadingTask.promise;
  const totalPages = sourcePdf.numPages;

  const outputPdf = await PDFDocument.create();

  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
    onProgress?.({ page: pageNumber, totalPages });
    const page = await sourcePdf.getPage(pageNumber);
    const pointViewport = page.getViewport({ scale: 1 });
    const renderViewport = page.getViewport({ scale: renderScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(renderViewport.width));
    canvas.height = Math.max(1, Math.round(renderViewport.height));

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法初始化瀏覽器 Canvas 繪圖環境');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', jpegQuality),
    );
    if (!blob) throw new Error(`第 ${pageNumber} 頁轉檔失敗`);

    const jpegBytes = new Uint8Array(await blob.arrayBuffer());
    const embeddedImage = await outputPdf.embedJpg(jpegBytes);
    const outPage = outputPdf.addPage([pointViewport.width, pointViewport.height]);
    outPage.drawImage(embeddedImage, {
      x: 0,
      y: 0,
      width: pointViewport.width,
      height: pointViewport.height,
    });

    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
  }

  await sourcePdf.destroy();

  const compressedData = await outputPdf.save({ useObjectStreams: true });
  const compressedBytes = compressedData.byteLength;
  const ratioPercent =
    originalBytes > 0 ? Math.round(((originalBytes - compressedBytes) / originalBytes) * 100) : 0;

  return {
    bytes: compressedData,
    originalBytes,
    compressedBytes,
    pageCount: totalPages,
    ratioPercent,
    wasLarger: compressedBytes >= originalBytes,
  };
}
