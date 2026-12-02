import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Core modules that must stay independent of the host package. */
const CORE_MODULES = [
  "workflow/status.ts",
  "workflow/close.ts",
  "lib/paths.ts",
  "lib/plugin-files.ts",
  "lib/errors.ts",
];

const HOST_PACKAGE = "@opencode/plugin";

describe("core modules", () => {
  it.each(CORE_MODULES)("%s does not import the host package", (file) => {
    const source = fs.readFileSync(path.join(HERE, file), "utf8");

    expect(source).not.toContain(`from "${HOST_PACKAGE}"`);
    expect(source).not.toContain(`from '${HOST_PACKAGE}'`);
    expect(source).not.toContain(`import("${HOST_PACKAGE}")`);
  });
});
