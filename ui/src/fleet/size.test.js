import { describe, expect, it } from "vitest";
import { sizeDifference, sizeFacts, sizeWords } from "./size.js";

const size = (more) => ({ name: null, vcpu: 4, memory_mb: 8192, disk_gb: 25, ...more });
const values = (record, options) => Object.fromEntries(sizeFacts(record, options).map(({ label, value }) => [label, value]));

describe("sizes", () => {
  it("writes what is known", () => {
    expect(sizeWords(size())).toBe("4 vCPU, 8 GB, 25 GB disk");
    expect(sizeWords(size({ name: "large", disk_gb: null }))).toBe("large, 4 vCPU, 8 GB");
    expect(sizeWords({ name: "s-4vcpu-8gb", vcpu: null, memory_mb: null, disk_gb: null })).toBe("s-4vcpu-8gb");
    expect(sizeWords(null)).toBe("");
  });

  it("says how the selected size differs from the requested one", () => {
    expect(sizeDifference(size(), size({ disk_gb: 160 }))).toBe("");
    expect(sizeDifference(size(), size({ memory_mb: 16384 }))).toBe("more memory than requested");
    expect(sizeDifference(size(), size({ vcpu: 2, memory_mb: 16384 }))).toBe("fewer vCPU and more memory than requested");
    expect(sizeDifference(null, size())).toBe("");
    expect(sizeDifference(size(), size({ vcpu: null, memory_mb: null }))).toBe("");
  });
});

describe("the facts of a record", () => {
  it("shows the price and the cost, with about for an estimate", () => {
    const node_size = { requested: size(), selected: size({ name: "s-4vcpu-8gb", disk_gb: 160 }) };
    expect(values({ node_size, billed: true, hourly_price: 0.07143, price_estimated: true, cost: 1.234 })).toEqual({
      "Requested size": "4 vCPU, 8 GB, 25 GB disk",
      "Selected size": "s-4vcpu-8gb, 4 vCPU, 8 GB, 160 GB disk",
      Price: "about $0.07143/h",
      "Cost so far": "about $1.23",
    });
  });

  it("does not call an unknown price free", () => {
    expect(values({ billed: true, hourly_price: null, cost: null })).toMatchObject({ Price: "No price", "Cost so far": "No price" });
    expect(values({ billed: false, hourly_price: null, cost: null })).toMatchObject({ Price: "Not billed", "Cost so far": "Not billed" });
    expect(values({ billed: false, hourly_price: 0.071 }).Price).toBe("$0.071/h, not billed");
  });

  it("is empty for a server without the new fields", () => {
    expect(values({})).toEqual({ "Requested size": "", "Selected size": "", Price: "", "Cost so far": "" });
    expect(values({ hourly_price: 0.071 }, { requested: "small, 2 vCPU, 4 GB" })).toMatchObject({
      "Requested size": "small, 2 vCPU, 4 GB",
      Price: "$0.071/h",
    });
  });
});
