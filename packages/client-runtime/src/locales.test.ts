import { describe, expect, it } from "vite-plus/test";

import { nativeLanguageName, resolveLocaleSelection } from "./locales.ts";

const SUPPORTED = ["en", "nl", "pt-BR", "zh"];

describe("resolveLocaleSelection", () => {
  it.each([
    [["pt-BR-u-nu-latn", "en-GB"], "pt-BR", "pt-BR-u-nu-latn"],
    [["nl-NL-u-nu-latn", "en-US"], "nl", "nl-NL-u-nu-latn"],
    [["nl-BE", "en-US"], "nl", "nl-BE"],
    [["zh-TW-u-nu-latn", "en-US"], "en", "en-US"],
    [["xx-XX"], "en", "en"],
  ] as const)("system languages %j", (systemLocales, catalogLocale, formattingLocale) => {
    expect(resolveLocaleSelection("system", systemLocales, SUPPORTED, "en")).toEqual({
      catalogLocale,
      formattingLocale,
    });
  });

  it("selects Dutch explicitly and exposes its native display name", () => {
    expect(resolveLocaleSelection("nl", ["en-US"], SUPPORTED, "en")).toEqual({
      catalogLocale: "nl",
      formattingLocale: "nl",
    });
    expect(resolveLocaleSelection("unknown", ["nl-NL"], SUPPORTED, "en")).toEqual({
      catalogLocale: "nl",
      formattingLocale: "nl-NL",
    });
    expect(nativeLanguageName("nl")).toBe("Nederlands");
  });
});
