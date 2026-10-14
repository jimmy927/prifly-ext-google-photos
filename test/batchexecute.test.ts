import { describe, expect, test } from "bun:test";
import {
  buildRequest,
  chunksOf,
  freqOf,
  matchEnd,
  readAnswer,
  stripPrefix,
  type Tokens,
} from "../batchexecute";
import { framed } from "./fake-helper";

const TOKENS: Tokens = {
  at: "AT:tok/en+1",
  fsid: "-987",
  bl: "boq_photos_1",
  path: "/_/PhotosUi/",
  rapt: "",
  account: "",
};

describe("request framing", () => {
  test("f.req holds the payload as a JSON string inside JSON", () => {
    const freq = freqOf("EzkLib", ["kittens", null, null]);
    expect(JSON.parse(freq)).toEqual([[["EzkLib", '["kittens",null,null]', null, "generic"]]]);
  });

  test("the body carries f.req and at, url-encoded, and ends with &", () => {
    const request = buildRequest(TOKENS, "EzkLib", ["kittens", null, null], "/search/kittens");
    expect(request.method).toBe("POST");
    expect(request.headers?.["content-type"]).toBe(
      "application/x-www-form-urlencoded;charset=UTF-8",
    );
    const body = request.body ?? "";
    expect(body.endsWith("&")).toBe(true);
    expect(body).toContain(`at=${encodeURIComponent("AT:tok/en+1")}&`);
    const form = new URLSearchParams(body);
    expect(form.get("at")).toBe("AT:tok/en+1");
    expect(form.get("f.req")).toBe(freqOf("EzkLib", ["kittens", null, null]));
  });

  test("the query names the rpcid, the page tokens, pageId=none and rt=c", () => {
    const url = new URL(buildRequest(TOKENS, "Z5xsfc", [], "/albums").url);
    expect(url.origin + url.pathname).toBe(
      "https://photos.google.com/_/PhotosUi/data/batchexecute",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      rpcids: "Z5xsfc",
      "source-path": "/albums",
      "f.sid": "-987",
      bl: "boq_photos_1",
      pageId: "none",
      rt: "c",
    });
  });

  test("rapt is sent only when the page had one", () => {
    const url = new URL(buildRequest({ ...TOKENS, rapt: "R1" }, "Z5xsfc", []).url);
    expect(url.searchParams.get("rapt")).toBe("R1");
  });
});

describe("response framing", () => {
  test("the )]}' prefix is dropped", () => {
    expect(stripPrefix(")]}'\n\n[1]")).toBe("\n\n[1]");
    expect(stripPrefix("[1]")).toBe("[1]");
  });

  test("matchEnd skips brackets inside strings and escaped quotes", () => {
    const text = 'x["a]\\"[", [1, {"b": "}"}]] tail';
    expect(text.slice(1, matchEnd(text, 1))).toBe('["a]\\"[", [1, {"b": "}"}]]');
  });

  test("length-prefixed chunks are each read, whatever the length lines say", () => {
    const body = framed("EzkLib", [["x"], "next"]);
    const chunks = chunksOf(body);
    expect(chunks).toHaveLength(2);
    expect((chunks[1] as unknown[][])[0]?.[0]).toBe("e");
    const wrong = body.replace(/\n\d+\n/, "\n3\n");
    expect(chunksOf(wrong)).toHaveLength(2);
  });

  test("the wrb.fr payload is parsed a second time", () => {
    const value = [[["key1", ["https://lh3.googleusercontent.com/a", 1, 2]]], "page2"];
    expect(readAnswer(framed("EzkLib", value), "EzkLib")).toEqual({ ok: true, value });
  });

  test("text with brackets, quotes and non-ASCII inside the payload survives", () => {
    const value = ['Café "]" [ü]', "\u{1F431}"];
    expect(readAnswer(framed("EzkLib", value), "EzkLib")).toEqual({ ok: true, value });
  });

  test("an answer without length lines reads the same", () => {
    const line = JSON.stringify([["wrb.fr", "Z5xsfc", "[[],null]", null, null, null, "generic"]]);
    expect(readAnswer(`)]}'\n\n${line}\n`, "Z5xsfc")).toEqual({ ok: true, value: [[], null] });
  });

  test("a refusal (null payload, status at [5]) is said with its code", () => {
    const line = JSON.stringify([["wrb.fr", "XwAOJf", null, null, null, [3], "generic"]]);
    expect(readAnswer(`)]}'\n\n${line.length}\n${line}\n`, "XwAOJf")).toEqual({
      ok: false,
      code: 3,
      message: "Google Photos refused XwAOJf (error 3).",
    });
  });

  test("an answer for another rpcid is no answer", () => {
    const answer = readAnswer(framed("Z5xsfc", []), "EzkLib");
    expect(answer.ok).toBe(false);
  });
});
