import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── mock fs/promises readFile ─────────────────────────────────────────────────
vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
}))

// ── mock pdf-parse (default CJS export) ──────────────────────────────────────
vi.mock('pdf-parse', () => ({
  default: vi.fn().mockResolvedValue({
    text: '  Hello\r\nWorld  \n\n\n  Foo  ',
    numpages: 2,
    info: {},
  }),
}))

import { readFile } from 'fs/promises'
import pdfParse from 'pdf-parse'
import { normalise, extractPdfText } from '../../indexer/pdf.js'

const mockReadFile = vi.mocked(readFile)
const mockPdfParse = vi.mocked(pdfParse)

describe('normalise', () => {
  it('collapses carriage returns', () => {
    expect(normalise('line1\r\nline2')).toBe('line1\nline2')
  })

  it('collapses standalone CRs', () => {
    expect(normalise('line1\rline2')).toBe('line1\nline2')
  })

  it('collapses multiple spaces and tabs into one space', () => {
    expect(normalise('word1   word2\t\tword3')).toBe('word1 word2 word3')
  })

  it('reduces more than 2 consecutive newlines to exactly 2', () => {
    expect(normalise('a\n\n\n\nb')).toBe('a\n\nb')
  })

  it('trims leading and trailing whitespace', () => {
    expect(normalise('  hello  ')).toBe('hello')
  })

  it('preserves intentional double newlines (paragraph breaks)', () => {
    const result = normalise('para one\n\npara two')
    expect(result).toBe('para one\n\npara two')
  })
})

describe('extractPdfText', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockReadFile.mockResolvedValue(Buffer.from('%PDF-fake'))
    mockPdfParse.mockResolvedValue({
      text: '  Hello\r\nWorld  \n\n\n  Foo  ',
      numpages: 2,
      info: {},
      metadata: null,
    } as ReturnType<typeof pdfParse> extends Promise<infer T> ? T : never)
  })

  it('throws when the file extension is not .pdf', async () => {
    await expect(extractPdfText('/some/file.docx')).rejects.toThrow('Not a PDF')
  })

  it('returns normalised text and page count', async () => {
    const result = await extractPdfText('/docs/report.pdf')
    expect(result.pageCount).toBe(2)
    expect(result.text).not.toContain('\r')
    expect(result.text).not.toMatch(/\n{3,}/)
    expect(result.text).toBe(result.text.trim())
  })

  it('reads the file from the given path', async () => {
    await extractPdfText('/some/file.pdf')
    expect(mockReadFile).toHaveBeenCalledWith('/some/file.pdf')
  })

  it('passes the file buffer to pdf-parse', async () => {
    const buf = Buffer.from('%PDF-fake')
    mockReadFile.mockResolvedValue(buf)
    await extractPdfText('/docs/doc.pdf')
    expect(mockPdfParse).toHaveBeenCalledWith(buf)
  })
})
