import { describe, expect, it } from "vitest";
import { shouldFadeAndDismissAfterPraise } from "./popupLifecycle";

describe("popupLifecycle", () => {
  it("cancels fade/dismiss when a new reminder arrived during praise animation", () => {
    // At click time remaining was 0, but by timeout latestQueueLength became 1
    expect(shouldFadeAndDismissAfterPraise(1)).toBe(false);
    expect(shouldFadeAndDismissAfterPraise(0)).toBe(true);
  });
});
