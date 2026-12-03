import { describe, expect, it } from "vitest";
import { whatsNew } from "./UpdateReview";

describe("update notes", () => {
  it("shows the What's new part of the release notes", () => {
    const notes = "## What's new\n\n- Undo and redo\n- **Diagram**: front panels\n\n## Install\n\n**Web app:** https://example\n";
    expect(whatsNew(notes)).toBe("- Undo and redo\n- **Diagram**: front panels");
    expect(whatsNew("Plain text notes")).toBe("Plain text notes");
  });
});
