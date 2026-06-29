import { readFile } from 'fs/promises'
import { extname } from 'path'
// pdf-parse ships CJS; Vitest/tsx both handle the default-import interop
// eslint-disable-next-line @typescript-eslint/no-require-imports
import pdfParse from 'pdf-parse'

export interface PdfResult {
  text: string
  pageCount: number
}

export async function extractPdfText(filePath: string): Promise<PdfResult> {
  if (extname(filePath).toLowerCase() !== '.pdf') {
    throw new Error(`Not a PDF: ${filePath}`)
  }

  const buf = await readFile(filePath)
  const { text, numpages } = await pdfParse(buf)

  return { text: normalise(text), pageCount: numpages }
}

export function normalise(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')       // collapse horizontal whitespace
    .replace(/\n{3,}/g, '\n\n')    // max two consecutive newlines
    .trim()
}
