import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

/** The only tracked file allowed to contain CJK. */
const ALLOWED = new Set(["README.zh-CN.md"]);

/** Extensions treated as binary and skipped even if git tracks them. */
const BINARY_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "ico",
  "webp",
  "bmp",
  "pdf",
  "zip",
  "gz",
  "tgz",
  "woff",
  "woff2",
  "ttf",
  "otf",
  "eot",
  "mp3",
  "mp4",
  "mov",
  "exe",
  "dll",
  "so",
  "dylib",
  "bin",
  "jar",
]);

/** CJK ideographs plus CJK punctuation; full-width forms such as the full-width colon are not CJK text. */
const CJK_PATTERN = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/** Tracked files plus new files that are not ignored, so fresh work is scanned before it is committed. */
function listTrackedAndNewFiles(): string[] {
  const output = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: ROOT, encoding: "utf8" },
  );
  return output.split("\0").filter((item) => item.length > 0);
}

function isTextFile(file: string): boolean {
  const extension = path.extname(file).slice(1).toLowerCase();
  return !BINARY_EXTENSIONS.has(extension);
}

describe("CJK scan", () => {
  it("has no CJK outside README.zh-CN.md", () => {
    const offenders: string[] = [];

    for (const file of listTrackedAndNewFiles()) {
      if (ALLOWED.has(path.posix.basename(file))) continue;
      if (!isTextFile(file)) continue;

      const text = fs.readFileSync(path.join(ROOT, file), "utf8");
      if (CJK_PATTERN.test(text)) offenders.push(file);
    }

    expect(offenders).toEqual([]);
  });
});
