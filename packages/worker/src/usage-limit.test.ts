import { expect, it } from "vitest";
import { usageLimitError } from "./usage-limit.js";

it("preserves the usage code and reset across Codex terminal envelopes", () => {
  const error = {
    codexErrorInfo: "usageLimitExceeded",
    message: "try again later",
    resetsAt: Date.now(),
  };
  for (const params of [
    error,
    { error, willRetry: false },
    { turn: { status: "failed", error } },
  ]) {
    expect(usageLimitError(params)).toEqual(JSON.stringify(error));
  }
  expect(
    usageLimitError({ error: { message: "usageLimitExceeded" } })
  ).toBeNull();
});
