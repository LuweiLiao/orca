import { useLayoutEffect, useState, type RefObject } from 'react'

/** The element a ref points at once committed, as state, so render never reads `ref.current`. */
export function useRefElement<T extends Element>(ref: RefObject<T | null>): T | null {
  const [element, setElement] = useState<T | null>(null)
  // Refs passed here point at a node that lives as long as the component reading it.
  useLayoutEffect(() => {
    setElement(ref.current)
  }, [ref])
  return element
}
