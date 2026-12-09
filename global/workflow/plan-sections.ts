/**
 * Plan sections: locate the body under a `## <heading>` and decide whether that
 * section is cleared. `/code` checks `## Open decisions` before coding, and
 * `/plan-close` checks both `## Open decisions` and `## Follow-ups`; the cleared
 * rule is defined only here.
 */

/** Take the raw text under `## <heading>` up to the next level-two or level-three heading; undefined when the section is absent. */
export function sectionBody(content: string, heading: string): string | undefined {
  const lines = content.split(/\r?\n/);
  const index = lines.findIndex((line) => line.trim() === heading);
  if (index === -1) return undefined;

  let end = lines.length;
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    if (/^#{2,3}\s/.test(lines[cursor])) {
      end = cursor;
      break;
    }
  }

  return lines.slice(index + 1, end).join("\n");
}

/** A section counts as cleared only when, after removing comments and blank lines, exactly `- None` remains; missing sections, `- None.`, or leftover items all count as not cleared. */
export function isClearedSection(body: string | undefined): boolean {
  if (body === undefined) return false;

  const lines = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  return lines.length === 1 && lines[0] === "- None";
}
