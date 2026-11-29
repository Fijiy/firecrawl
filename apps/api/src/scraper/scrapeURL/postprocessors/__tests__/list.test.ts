// Kenward's fork: every postprocessor is in README.md's table, so none is added without a record of it.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { postprocessors } from "..";

vi.mock("../../../../lib/html-to-markdown", () => ({ parseMarkdown: async (html: string) => html }));

describe("the postprocessors' list", () => {
  it("has a row in README.md for each one", () => {
    const readme = readFileSync(join(__dirname, "..", "README.md"), "utf8");
    for (const postprocessor of postprocessors) expect(readme).toMatch(new RegExp(`^\\| ${postprocessor.name} \\| \`${postprocessor.name}\\.ts\` \\|`, "m"));
  });
});
