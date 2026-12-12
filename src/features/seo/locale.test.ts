import { describe, expect, it } from "vitest";
import { ogLocale } from "./locale";

describe("ogLocale", () => {
  it("maps primary subtags to language_TERRITORY", () => {
    expect(ogLocale("en")).toBe("en_US");
    expect(ogLocale("es")).toBe("es_ES");
    expect(ogLocale("ja")).toBe("ja_JP");
    expect(ogLocale("ko")).toBe("ko_KR");
    expect(ogLocale("zh")).toBe("zh_CN");
    expect(ogLocale("en-US")).toBe("en_US");
  });

  it("omits the tag for undetermined or empty languages", () => {
    expect(ogLocale("und")).toBeUndefined();
    expect(ogLocale("")).toBeUndefined();
  });
});
