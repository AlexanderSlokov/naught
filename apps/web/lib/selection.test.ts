import { describe, expect, it } from "vitest";
import { parseAxisParam, parseSubjectParam, selectionHref } from "./selection";

describe("parseAxisParam", () => {
  it("accepts every valid axis name", () => {
    expect(parseAxisParam("deps")).toBe("deps");
    expect(parseAxisParam("image")).toBe("image");
    expect(parseAxisParam("placement")).toBe("placement");
    expect(parseAxisParam("config")).toBe("config");
    expect(parseAxisParam("credentials")).toBe("credentials");
  });

  it("defaults to deps when the parameter is missing or unknown", () => {
    expect(parseAxisParam(undefined)).toBe("deps");
    expect(parseAxisParam("")).toBe("deps");
    expect(parseAxisParam("unknown-axis")).toBe("deps");
  });

  it("uses the first value when the query parameter repeats", () => {
    expect(parseAxisParam(["image", "deps"])).toBe("image");
    expect(parseAxisParam(["invalid", "image"])).toBe("deps");
  });
});

describe("parseSubjectParam", () => {
  it("returns a non-empty subject identifier as provided", () => {
    expect(parseSubjectParam("pkg:npm/lodash@4.17.20")).toBe(
      "pkg:npm/lodash@4.17.20",
    );
  });

  it("returns null when missing or blank", () => {
    expect(parseSubjectParam(undefined)).toBeNull();
    expect(parseSubjectParam("")).toBeNull();
    expect(parseSubjectParam("   ")).toBeNull();
  });

  it("uses the first value when the query parameter repeats", () => {
    expect(
      parseSubjectParam(["pkg:npm/ms@2.1.3", "pkg:npm/lodash@4.17.20"]),
    ).toBe("pkg:npm/ms@2.1.3");
  });
});

describe("selectionHref", () => {
  it("builds an axis-only link when no subject is selected", () => {
    expect(selectionHref("image")).toBe("/?axis=image");
    expect(selectionHref("deps", null)).toBe("/?axis=deps");
    expect(selectionHref("deps", "")).toBe("/?axis=deps");
  });

  it("encodes both axis and subject for shareable links", () => {
    expect(selectionHref("deps", "pkg:npm/@scope/pkg@1.0.0")).toBe(
      "/?axis=deps&subject=pkg%3Anpm%2F%40scope%2Fpkg%401.0.0",
    );
  });
});
