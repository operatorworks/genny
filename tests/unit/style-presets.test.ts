import { expect, test } from "vitest";
import { StyleSelection } from "@genny/contracts";
import { stylePresets } from "../../apps/web/src/stylePresets.js";
test("twelve unique usable styles distinguish paint from ink", () => {
  const styles = StyleSelection.array().parse(stylePresets);
  expect(styles).toHaveLength(12);
  for (const field of ["name", "text"] as const)
    expect(new Set(styles.map((s) => s[field])).size).toBe(12);
  expect(styles[1].text).toContain("brushstrokes");
  expect(styles[2].text).toContain("hatching");
  for (const style of styles)
    expect(style.text).not.toMatch(/magic|gathering/i);
});
