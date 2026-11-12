import { describe, it, expect } from "vitest";
import { cameraEv100, shutterSeconds } from "./exposure";
import { formatEv, formatInFocus, formatMetres, formatShutterSpeed } from "./format";
import { circleOfConfusion, focusLimitsM, minFocusM } from "./lens";

describe("shutter speed text", () => {
  it("slow speeds are decimal seconds, not a rounded fraction: 0.8 s, 0.667 s, 0.4 s", () => {
    expect(formatShutterSpeed(shutterSeconds(360, 1.25))).toBe("0.8 s");
    expect(formatShutterSpeed(2 / 3)).toBe("0.667 s");
    expect(formatShutterSpeed(0.4)).toBe("0.4 s");
  });
  it("1/48 at 180 degrees and 24 fps, 1/50 at 172.8, and 23.976 fps at 180 degrees reads 1/48 too", () => {
    expect(formatShutterSpeed(shutterSeconds(180, 24))).toBe("1/48 s");
    expect(formatShutterSpeed(shutterSeconds(172.8, 24))).toBe("1/50 s");
    expect(formatShutterSpeed(shutterSeconds(180, 23.976))).toBe("1/48 s");
  });
  it("one second is 1.0 s, half a second 1/2 s, 2.5 s is 2.5 s", () => {
    expect(formatShutterSpeed(1)).toBe("1.0 s");
    expect(formatShutterSpeed(shutterSeconds(360, 1))).toBe("1.0 s");
    expect(formatShutterSpeed(0.5)).toBe("1/2 s");
    expect(formatShutterSpeed(2.5)).toBe("2.5 s");
  });
  it("the fastest schema-valid speed, 1 degree at 120 fps, is 1/43200 s", () => {
    expect(formatShutterSpeed(shutterSeconds(1, 120))).toBe("1/43200 s");
  });
  it("is within 0.5% of the true time whichever form it takes", () => {
    for (const angle of [1, 45, 90, 172.8, 180, 270, 360]) for (const fps of [1, 1.25, 3, 7, 12, 23.976, 24, 29.97, 48, 59.94, 120]) {
      const t = shutterSeconds(angle, fps);
      const text = formatShutterSpeed(t);
      const shown = text.startsWith("1/") ? 1 / Number(text.slice(2, -2)) : Number(text.slice(0, -2));
      expect(Math.abs(shown - t) / t).toBeLessThanOrEqual(0.005);
    }
  });
});

describe("EV text", () => {
  it("one decimal, and never negative zero: f/1, 1 s, ISO 102 is 0.0", () => {
    const ev = cameraEv100(1, 1, 102, 0);
    expect(ev).toBeLessThan(0);
    expect(formatEv(ev)).toBe("0.0");
    expect(formatEv(5.56)).toBe("5.6");
    expect(formatEv(-2.34)).toBe("-2.3");
    expect(formatEv(-0)).toBe("0.0");
  });
});

describe("distance text", () => {
  it("two decimals below 10 m, one from 10 m to 100 m, whole metres above", () => {
    expect(formatMetres(2.739)).toBe("2.74 m");
    expect(formatMetres(31.004)).toBe("31.0 m");
    expect(formatMetres(226.4)).toBe("226 m");
  });
  it("in focus from 2.74 m to 3.32 m, and to infinity as the symbol", () => {
    expect(formatInFocus(2.739, 3.316)).toBe("from 2.74 m to 3.32 m");
    expect(formatInFocus(15.5, Infinity)).toBe("from 15.5 m to ∞");
  });
  it("adds digits until the limits differ: 400 mm f/0.95 at minimum focus", () => {
    const l = focusLimitsM(400, 0.95, circleOfConfusion(36, 24), minFocusM(400));
    expect(l.farM).toBeGreaterThan(l.nearM);
    expect(formatMetres(l.nearM)).toBe(formatMetres(l.farM)); // the usual precision cannot tell them apart
    const text = formatInFocus(l.nearM, l.farM);
    const [near, far] = text.replace("from ", "").split(" to ");
    expect(near).not.toBe(far);
    expect(text).toBe("from 0.47999 m to 0.48001 m");
  });
});
