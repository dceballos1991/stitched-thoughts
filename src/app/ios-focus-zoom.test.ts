import { describe, expect, it } from "vitest";
import { isIosWebKit, stopIosFocusZoom, withMaximumScale } from "./ios-focus-zoom";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
const PIXEL = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15";

describe("ios focus zoom", () => {
  it("knows iPhones and iPads (which report a Mac with touch) from everything else", () => {
    expect(isIosWebKit({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe(true);
    expect(isIosWebKit({ userAgent: MAC, maxTouchPoints: 5 })).toBe(true);
    expect(isIosWebKit({ userAgent: MAC, maxTouchPoints: 0 })).toBe(false);
    expect(isIosWebKit({ userAgent: PIXEL, maxTouchPoints: 5 })).toBe(false);
  });

  it("adds maximum-scale once", () => {
    const base = "width=device-width, initial-scale=1, viewport-fit=cover";
    expect(withMaximumScale(base)).toBe(`${base}, maximum-scale=1`);
    expect(withMaximumScale(withMaximumScale(base))).toBe(`${base}, maximum-scale=1`);
  });

  it("caps the viewport on iOS only", () => {
    const meta = document.createElement("meta");
    meta.name = "viewport";
    meta.content = "width=device-width, initial-scale=1";
    document.head.append(meta);
    stopIosFocusZoom(document, { userAgent: PIXEL, maxTouchPoints: 5 } as Navigator);
    expect(meta.content).toBe("width=device-width, initial-scale=1");
    stopIosFocusZoom(document, { userAgent: IPHONE, maxTouchPoints: 5 } as Navigator);
    expect(meta.content).toBe("width=device-width, initial-scale=1, maximum-scale=1");
    meta.remove();
  });
});
