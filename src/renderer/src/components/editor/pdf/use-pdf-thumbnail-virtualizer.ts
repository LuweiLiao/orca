import { useEffect, type RefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

// Why: only the rows in view hold a canvas; a few above and below keep scrolling smooth.
const OVERSCAN = 3

/** Owns the thumbnail strip's virtualizer so the strip itself stays compiler-memoized. */
export function usePdfThumbnailVirtualizer({
  pageCount,
  rowHeight,
  currentPage,
  scrollRef
}: {
  pageCount: number
  rowHeight: number
  currentPage: number
  scrollRef: RefObject<HTMLDivElement | null>
}) {
  const virtualizer = useVirtualizer({
    count: pageCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: OVERSCAN
  })
  useEffect(() => {
    virtualizer.measure()
  }, [rowHeight, virtualizer])
  // Why: the strip follows the reader, but only when the current page has left its view.
  useEffect(() => {
    virtualizer.scrollToIndex(currentPage - 1, { align: 'auto' })
  }, [currentPage, virtualizer])
  return { totalSize: virtualizer.getTotalSize(), items: virtualizer.getVirtualItems() }
}
