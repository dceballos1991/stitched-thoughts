/**
 * iOS Safari (and every iOS browser, all WebKit) zooms the page in
 * when a focused field's text is under 16px, and leaves it zoomed:
 * every dialog then runs off the right edge. Our fields are 14px mono
 * by design, so instead of growing them we tell iOS the page's
 * maximum scale is 1. iOS ignores that limit for pinch gestures
 * (since iOS 10), so people can still zoom; it only stops the focus
 * zoom. Other platforms honour the limit as a pinch block, so it is
 * added on iOS alone.
 */
export function isIosWebKit(nav: Pick<Navigator, "userAgent" | "maxTouchPoints">): boolean {
  // iPadOS reports a Mac user agent; a Mac with touch points is an iPad.
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

export function withMaximumScale(content: string): string {
  if (/maximum-scale/.test(content)) {
    return content;
  }
  return content.trim() === "" ? "maximum-scale=1" : `${content}, maximum-scale=1`;
}

export function stopIosFocusZoom(doc: Document = document, nav: Navigator = navigator): void {
  if (!isIosWebKit(nav)) {
    return;
  }
  const meta = doc.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (meta === null) {
    return;
  }
  meta.content = withMaximumScale(meta.content);
}
