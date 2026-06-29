export interface Chunk {
  text: string
  index: number
}

/**
 * Splits text into overlapping chunks using sentence/paragraph boundaries.
 * Tries to break at ". " or "\n" boundaries before falling back to spaces.
 */
export function chunkText(text: string, size: number, overlap: number): Chunk[] {
  if (text.length === 0) return []
  if (text.length <= size) return [{ text, index: 0 }]

  const chunks: Chunk[] = []
  let start = 0
  let idx = 0

  while (start < text.length) {
    const end = findEnd(text, start, size)
    const chunk = text.slice(start, end).trim()

    if (chunk.length > 0) {
      chunks.push({ text: chunk, index: idx++ })
    }

    // Next window starts overlap characters before this window ended
    const nextStart = end - overlap
    if (nextStart <= start) {
      // Guard against infinite loop when overlap >= size
      start = end
    } else {
      start = nextStart
    }
  }

  return chunks
}

/**
 * Finds a clean split point near `start + size`, preferring natural language
 * boundaries in descending priority: paragraph > sentence > newline > space.
 */
function findEnd(text: string, start: number, size: number): number {
  const hardEnd = Math.min(start + size, text.length)

  if (hardEnd === text.length) return hardEnd

  // Search backwards from hardEnd for the best boundary
  const slice = text.slice(start, hardEnd)
  const minLen = size * 0.5

  for (const sep of ['\n\n', '. ', '\n', ' ']) {
    const pos = slice.lastIndexOf(sep)
    if (pos >= minLen) {
      return start + pos + sep.length
    }
  }

  return hardEnd
}
