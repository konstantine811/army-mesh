/** Resizing the history is not a manual scroll away from the newest message. */
export function trackHistoryResize(element: HTMLElement, nearBottom: { current: boolean }, onBottom: (value: boolean) => void) {
  let measuredHeight = element.clientHeight;
  const resize = () => {
    if (!element.clientHeight) return; // The mobile chat may be hidden behind its list.
    measuredHeight = element.clientHeight;
    if (nearBottom.current) {
      element.scrollTop = element.scrollHeight;
      onBottom(true);
    }
  };
  const scroll = () => {
    // A keyboard resize can emit scroll before ResizeObserver delivers its callback.
    if (!element.clientHeight || element.clientHeight !== measuredHeight) return;
    nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
    onBottom(nearBottom.current);
  };
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize);
  observer?.observe(element);
  window.addEventListener('resize', resize);
  element.addEventListener('scroll', scroll, { passive: true });
  return () => {
    observer?.disconnect();
    window.removeEventListener('resize', resize);
    element.removeEventListener('scroll', scroll);
  };
}
