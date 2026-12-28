import { describe, expect, it } from "vitest";
import { addUp, everyBucket, guessShape, shape } from "@/shared/chart";
import type { ResultColumn } from "@/shared/browse";

const c = (name: string, family: ResultColumn["family"]): ResultColumn => ({ name, type: family, family });

describe("chart shaping", () => {
  it("fills in months without rows", () => {
    expect(everyBucket("2025-11-01", "2026-02-01", "month")).toEqual(["2025-11-01", "2025-12-01", "2026-01-01", "2026-02-01"]);
    expect(everyBucket("2025-01-31 22:00:00", "2025-02-01 01:00:00", "hour")).toHaveLength(4);
    const data = shape({ type: "line", agg: "count", bins: 10, bucket: "month" }, [c("x", "datetime"), c("value", "number")], [["2025-01-01", "5"], ["2025-03-01", "7"]]);
    expect(data).toMatchObject({ labels: ["2025-01-01", "2025-02-01", "2025-03-01"], series: [{ values: [5, 0, 7] }] });
  });
  it("leaves gaps where an average has no rows", () => {
    const data = shape({ type: "line", agg: "avg", bins: 10, bucket: "month" }, [c("x", "datetime"), c("value", "number")], [["2025-01-01", "5"], ["2025-03-01", "7"]]);
    expect(data).toMatchObject({ series: [{ values: [5, null, 7] }] });
  });
  it("adds small groups up as Other without losing any", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ["a", `g${i}`, String(10 - i)]);
    const data = shape({ type: "bar", agg: "count", bins: 10 }, [c("x", "text"), c("series", "text"), c("value", "number")], rows);
    if (data.kind !== "category") throw new Error();
    expect(data.series).toHaveLength(7);
    expect(data.series.at(-1)).toEqual({ name: "Other", values: [4 + 3 + 2 + 1] });
  });
  it("doesn't add up averages", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ["a", `g${i}`, String(10 - i)]);
    const data = shape({ type: "bar", agg: "avg", bins: 10 }, [c("x", "text"), c("series", "text"), c("value", "number")], rows);
    expect(data).toMatchObject({ folded: 4 });
    if (data.kind === "category") expect(data.series.some((s) => s.name === "Other")).toBe(false);
  });
  it("adds up rows that share a mark instead of hiding all but the last", () => {
    expect(addUp([["jan", "10.5"], ["feb", "1"], ["jan", "4"], ["feb", null], ["mar", null]])).toEqual([["jan", "14.5"], ["feb", "1"], ["mar", null]]);
    expect(addUp([["jan", "paid", "1"], ["jan", "lost", "2"]])).toHaveLength(2);
  });
  it("reads any result with a number in it", () => {
    expect(guessShape([c("status", "enum"), c("n", "number")])).toEqual({ x: 0, value: 1, series: -1 });
    expect(guessShape([c("name", "text")])).toBeNull();
  });
});
