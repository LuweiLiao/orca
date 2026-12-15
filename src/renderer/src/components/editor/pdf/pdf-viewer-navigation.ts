import type { EventBus, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs'
import type { SynctexRect } from './pdf-synctex-parser'
import { flashPdfRect, pdfPageGeometry, pdfPointAt } from './pdf-page-geometry'

// Why ~1s: a tab switch can take several frames before its pane has a height.
const REVEAL_LAYOUT_ATTEMPTS = 60
// Why: keep a line of context above the revealed line instead of pinning it to the edge.
const REVEAL_MARGIN_PT = 36

export type PdfViewerNavigation = {
  /** Jumps to a page; a pending position restore then leaves the reader there. */
  goToPage: (pageNumber: number) => void
  /** Jumps to an outline destination, the same way. */
  goToDestination: (dest: string | unknown[]) => void
  /** Scrolls a SyncTeX rect into view and flashes it, once pages are laid out. */
  revealRect: (rect: SynctexRect) => void
  /** The page and SyncTeX coordinates (PDF points from the top-left) under a pointer. */
  pointAt: (event: MouseEvent) => { page: number; x: number; y: number } | null
}

export function createPdfViewerNavigation(
  viewer: PDFViewer,
  eventBus: EventBus,
  linkService: PDFLinkService,
  container: HTMLDivElement,
  isCancelled: () => boolean,
  markUserMoved: () => void
): PdfViewerNavigation {
  const goToPage = (pageNumber: number): void => {
    markUserMoved()
    viewer.currentPageNumber = pageNumber
  }
  const goToDestination = (dest: string | unknown[]): void => {
    markUserMoved()
    void linkService.goToDestination(dest).catch(() => {})
  }
  const revealRect = (rect: SynctexRect): void => {
    let attempts = 0
    const run = (): void => {
      if (isCancelled()) {
        return
      }
      const page = pdfPageGeometry(viewer, rect.page)
      // Why: a just-activated tab lays out a frame later; pdf.js needs real sizes to scroll.
      if (!page || container.clientHeight === 0) {
        if (++attempts < REVEAL_LAYOUT_ATTEMPTS) {
          requestAnimationFrame(run)
        }
        return
      }
      markUserMoved()
      const [, pdfTop] = page.toPdf(0, 0)
      const top = pdfTop - rect.top + REVEAL_MARGIN_PT
      viewer.scrollPageIntoView({
        pageNumber: rect.page,
        destArray: [null, { name: 'XYZ' }, null, top, null],
        allowNegativeOffset: true
      })
      flashPdfRect(viewer, eventBus, rect)
    }
    if (viewer.pagesCount > 0) {
      run()
    } else {
      eventBus.on('pagesinit', run, { once: true })
    }
  }
  const pointAt = (event: MouseEvent): { page: number; x: number; y: number } | null =>
    pdfPointAt(viewer, container, event)
  return { goToPage, goToDestination, revealRect, pointAt }
}
