import { useEffect, type RefObject } from 'react';

/** Follow the visible viewport, including keyboards that overlay instead of resize. */
export function useChatViewport(ref: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    if (!open || !ref.current) return;
    const element = ref.current;
    const viewport = window.visualViewport;
    const mobile = window.matchMedia('(max-width: 680px)');
    const previousOverflow = document.body.style.overflow;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        document.body.style.overflow = mobile.matches ? 'hidden' : previousOverflow;
        element.style.setProperty('--chat-height', `${viewport?.height ?? window.innerHeight}px`);
        element.style.setProperty('--chat-top', `${viewport?.offsetTop ?? 0}px`);
      });
    };
    update();
    window.addEventListener('resize', update);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    mobile.addEventListener('change', update);
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('resize', update);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      mobile.removeEventListener('change', update);
      element.style.removeProperty('--chat-height');
      element.style.removeProperty('--chat-top');
    };
  }, [open, ref]);
}
