import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();

export async function readPdfPages(file: File, progress: (page: number, total: number) => void) {
  if (!file.size || file.size > 20 * 1024 * 1024) throw new Error('Choose a PDF up to 20 MB.');
  const task = getDocument({ data: await file.arrayBuffer(), useSystemFonts: false, disableFontFace: true });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 500) throw new Error('Choose a PDF with up to 500 pages.');
    const pages: string[] = [];
    let totalCharacters = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      progress(number, pdf.numPages);
      const page = await pdf.getPage(number);
      const reader = page.streamTextContent().getReader();
      const chunks: string[] = [];
      let pageCharacters = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const item of value.items) {
          if (!('str' in item) || !item.str) continue;
          const text = item.str + (item.hasEOL ? '\n' : ' ');
          pageCharacters += text.length;
          if (pageCharacters > 32_000) throw new Error(`Page ${number} exceeds the 32,000 character limit.`);
          totalCharacters += text.length;
          if (totalCharacters > 200_000) throw new Error('This PDF contains too much text. Split it into smaller documents and try again.');
          chunks.push(text);
        }
      }
      pages.push(chunks.join('').trim());
      page.cleanup();
    }
    if (!pages.some(Boolean)) throw new Error('This PDF has no selectable text. For a scanned document, upload a copy with text recognition (OCR).');
    return pages;
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') throw new Error('This PDF requires a password. Upload an unlocked copy.');
    if (error instanceof Error && error.name === 'InvalidPDFException') throw new Error('This file could not be read as a PDF. Choose another copy.');
    throw error;
  } finally {
    await task.destroy();
  }
}
