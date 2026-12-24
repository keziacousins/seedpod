import { describe, expect, it } from "vitest";
import { amount, money, perHour } from "./money.js";

describe("money", () => {
  it("writes an hourly price with up to 5 decimals and no zeros at the end", () => {
    expect([0.07143, 0.071, 0.5, 2, 0.0089285].map(perHour)).toEqual(["$0.07143/h", "$0.071/h", "$0.5/h", "$2/h", "$0.00893/h"]);
    expect(perHour(null)).toBe("");
    expect(perHour(undefined)).toBe("");
  });

  it("writes a total with 2 decimals, and says when it is under a cent", () => {
    expect([0, 0.004, 0.89, 12, 1234.5].map(money)).toEqual(["$0.00", "under $0.01", "$0.89", "$12.00", "$1,234.50"]);
  });

  it("says about for an estimate, and no price rather than $0", () => {
    expect(amount(0.89, true)).toBe("about $0.89");
    expect(amount(0.004, true)).toBe("under $0.01");
    expect(amount(null, true)).toBe("no price");
    expect(amount(undefined)).toBe("no price");
    expect(amount(0)).toBe("$0.00");
  });
});
