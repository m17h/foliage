/** Pointer capture that never throws (a pointer that is gone, or a scripted event, cannot be captured). */
export function capturePointer(element: Element, pointerId: number): void {
  try {
    element.setPointerCapture(pointerId)
  } catch {
    /* not an active pointer */
  }
}

export function releasePointer(element: Element, pointerId: number): void {
  try {
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId)
  } catch {
    /* already released */
  }
}
