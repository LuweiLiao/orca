import { type JSX, useEffect, useMemo, useRef, useState } from 'react'
import type * as pdfjsLib from 'pdfjs-dist'
import { VirtualizedList } from '@/components/ui/virtualized-list'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

const THUMBNAIL_WIDTH = 112
const ROW_GAP = 28

/** Page thumbnails, windowed so a long PDF never holds a canvas per page. */
export function PdfThumbnails({
  doc,
  currentPage,
  onNavigate
}: {
  doc: pdfjsLib.PDFDocumentProxy
  currentPage: number
  onNavigate: (pageNumber: number) => void
}): JSX.Element {
  const t = useTranslate()
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const pageNumbers = useMemo(
    () => Array.from({ length: doc.numPages }, (_, index) => index + 1),
    [doc.numPages]
  )
  const [aspect, setAspect] = useState(1.3)
  useEffect(() => {
    let cancelled = false
    void doc
      .getPage(1)
      .then((page) => {
        const viewport = page.getViewport({ scale: 1 })
        if (!cancelled && viewport.width > 0) {
          setAspect(viewport.height / viewport.width)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [doc])
  const rowHeight = Math.round(THUMBNAIL_WIDTH * aspect) + ROW_GAP
  return (
    <div
      ref={setScroller}
      className="h-full overflow-y-auto scrollbar-sleek"
      data-pdf-thumbnails=""
    >
      <VirtualizedList
        rows={pageNumbers}
        getRowKey={String}
        scrollElement={scroller}
        estimateRowHeightPx={rowHeight}
        activeRowKey={String(currentPage)}
        minimumRows={1}
        renderRow={(pageNumber) => {
          const current = pageNumber === currentPage
          return (
            <button
              type="button"
              data-pdf-thumbnail={pageNumber}
              data-current={current || undefined}
              aria-current={current ? 'page' : undefined}
              aria-label={t('auto.components.editor.PdfViewer.goToPage', 'Page {{page}}', {
                page: pageNumber
              })}
              onClick={() => onNavigate(pageNumber)}
              className="flex w-full flex-col items-center gap-1 pt-2 text-xs text-muted-foreground"
              style={{ height: rowHeight }}
            >
              <PdfThumbnailCanvas
                doc={doc}
                pageNumber={pageNumber}
                className={cn(
                  'rounded-sm bg-background shadow-xs ring-1 ring-border',
                  current && 'ring-2 ring-ring'
                )}
              />
              <span className={cn('tabular-nums', current && 'text-foreground')}>{pageNumber}</span>
            </button>
          )
        }}
      />
    </div>
  )
}

function PdfThumbnailCanvas({
  doc,
  pageNumber,
  className
}: {
  doc: pdfjsLib.PDFDocumentProxy
  pageNumber: number
  className: string
}): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }
    let cancelled = false
    let task: ReturnType<pdfjsLib.PDFPageProxy['render']> | null = null
    void doc
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled) {
          return
        }
        const unscaled = page.getViewport({ scale: 1 })
        const ratio = window.devicePixelRatio || 1
        const viewport = page.getViewport({ scale: (THUMBNAIL_WIDTH / unscaled.width) * ratio })
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        canvas.style.width = `${Math.floor(viewport.width / ratio)}px`
        canvas.style.height = `${Math.floor(viewport.height / ratio)}px`
        task = page.render({ canvas, viewport })
        return task.promise
      })
      .catch(() => {
        // A cancelled or failed thumbnail stays blank; the page itself still reads fine.
      })
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [doc, pageNumber])
  return <canvas ref={canvasRef} className={className} style={{ width: THUMBNAIL_WIDTH }} />
}
