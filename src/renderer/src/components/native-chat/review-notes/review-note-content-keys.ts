/** React keys from each item's own content, numbered only where the same content repeats. */
export function contentKeys(contents: readonly string[]): string[] {
  const seen = new Map<string, number>()
  return contents.map((content) => {
    const count = seen.get(content) ?? 0
    seen.set(content, count + 1)
    return count === 0 ? content : `${content}#${count}`
  })
}
