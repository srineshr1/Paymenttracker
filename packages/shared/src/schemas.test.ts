import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createExpenseSchema, updateExpenseSchema } from "./schemas.js";

const base = {
  merchant: "Swiggy",
  paidAt: "2026-12-26T10:00:00.000Z",
  source: "manual" as const,
};

describe("expense amount normalization", () => {
  it("pads a whole-rupee string to two decimals", () => {
    const parsed = createExpenseSchema.parse({ ...base, amount: "250" });
    assert.equal(parsed.amount, "250.00");
  });

  it("pads a one-decimal string to two decimals", () => {
    const parsed = createExpenseSchema.parse({ ...base, amount: "250.5" });
    assert.equal(parsed.amount, "250.50");
  });

  it("keeps an already two-decimal string unchanged", () => {
    const parsed = createExpenseSchema.parse({ ...base, amount: "250.00" });
    assert.equal(parsed.amount, "250.00");
  });

  it("normalizes numeric amounts to two decimals", () => {
    const parsed = createExpenseSchema.parse({ ...base, amount: 250 });
    assert.equal(parsed.amount, "250.00");
  });

  it("makes edited string amounts match stored two-decimal amounts", () => {
    const edited = createExpenseSchema.parse({ ...base, amount: "250" });
    const stored = createExpenseSchema.parse({ ...base, amount: "250.00" });
    assert.equal(edited.amount, stored.amount);
  });

  it("normalizes amounts on partial updates used by the edit flow", () => {
    const parsed = updateExpenseSchema.parse({ amount: "99.5" });
    assert.equal(parsed.amount, "99.50");
  });

  it("leaves amount unset when a partial update omits it", () => {
    const parsed = updateExpenseSchema.parse({ merchant: "Swiggy" });
    assert.equal(parsed.amount, undefined);
  });

  it("still rejects invalid amounts", () => {
    assert.equal(
      createExpenseSchema.safeParse({ ...base, amount: "250.555" }).success,
      false,
    );
    assert.equal(
      createExpenseSchema.safeParse({ ...base, amount: "0" }).success,
      false,
    );
    assert.equal(
      createExpenseSchema.safeParse({ ...base, amount: "abc" }).success,
      false,
    );
  });
});
