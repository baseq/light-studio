import { describe, it, expect } from "vitest";
import { ACTION_SAFE, TITLE_SAFE, deliveryFrame, type GuideName } from "./frame";
import { FrameGuideSchema, type FrameGuide } from "../schema/types";

describe("deliveryFrame", () => {
  it("gate is the whole gate", () => {
    expect(deliveryFrame(36, 24, "gate")).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
  it("16:9 on 36 x 24: full width, height 0.84375, centred", () => {
    const f = deliveryFrame(36, 24, "16:9");
    expect(f.width).toBe(1);
    expect(f.height).toBeCloseTo(0.84375, 9);
    expect(f.x).toBe(0);
    expect(f.y).toBeCloseTo((1 - 0.84375) / 2, 9);
  });
  it("2.39:1 on 36 x 24: height 0.6276", () => {
    const f = deliveryFrame(36, 24, "2.39:1");
    expect(f.width).toBe(1);
    expect(f.height).toBeCloseTo(0.6276, 4);
  });
  it("1.85:1 on 36 x 24", () => {
    expect(deliveryFrame(36, 24, "1.85:1").height).toBeCloseTo(36 / 1.85 / 24, 9);
  });
  it("4:3 on 36 x 24: full height, width 0.8889, centred", () => {
    const f = deliveryFrame(36, 24, "4:3");
    expect(f.height).toBe(1);
    expect(f.width).toBeCloseTo(0.8889, 4);
    expect(f.x).toBeCloseTo((1 - f.width) / 2, 12);
    expect(f.y).toBe(0);
  });
  it("a gate already of the guide's aspect is filled", () => {
    const f = deliveryFrame(16, 9, "16:9");
    expect(f.width).toBeCloseTo(1, 12);
    expect(f.height).toBeCloseTo(1, 12);
  });
  it("a tall gate is limited by width", () => {
    const f = deliveryFrame(10, 40, "16:9");
    expect(f.width).toBe(1);
    expect(f.height).toBeCloseTo(10 / (16 / 9) / 40, 12);
  });
  it("safe areas", () => {
    expect(ACTION_SAFE).toBe(0.93);
    expect(TITLE_SAFE).toBe(0.9);
  });
});

describe("guide names", () => {
  it("are exactly the schema's frame guides", () => {
    const fromSchema: GuideName[] = FrameGuideSchema.options;
    const both: FrameGuide[] = ["gate", "16:9", "1.85:1", "2.39:1", "4:3"] satisfies GuideName[];
    expect([...fromSchema].sort()).toEqual([...both].sort());
    // Each way assignable: a FrameGuide is a GuideName and back.
    const a: GuideName = "gate" as FrameGuide;
    const b: FrameGuide = "gate" as GuideName;
    expect(a).toBe(b);
  });
});
