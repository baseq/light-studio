import { describe, it, expect } from "vitest";
import { cameraEv100, shutterSeconds } from "./exposure";
import { autoIsoNote, formatEv, formatExposureOffset, formatInFocus, formatMetres, formatShutterSpeed, viewerCopyNote } from "./format";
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
  it("is within 0.5% of the true time whichever form it takes, measured on the time shown", () => {
    const cases: [number, number][] = [[19.9, 1], [143.28, 30], [179.1, 24]];
    for (const angle of [1, 45, 90, 172.8, 180, 270, 360]) for (const fps of [1, 1.25, 3, 7, 12, 23.976, 24, 29.97, 48, 59.94, 120]) cases.push([angle, fps]);
    for (const [angle, fps] of cases) {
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
  it("chooses the precision from the printed value: 9.995, 9.996, 99.95 and 99.96 on their own", () => {
    expect(formatMetres(9.994)).toBe("9.99 m");
    expect(formatMetres(9.996)).toBe("10.0 m");
    expect(formatMetres(99.94)).toBe("99.9 m");
    expect(formatMetres(99.96)).toBe("100 m");
    // 9.995 and 99.95 are just under their decimal values in binary, and round with the printed value's precision: 9.99 m, and 100 m (99.95 rounds up to 100.0)
    expect(formatMetres(9.995)).toBe("9.99 m");
    expect(formatMetres(99.95)).toBe("100 m");
  });
  it("both limits of a range print with the same decimals, and differ: 400 mm f/1.2 focused at 10.02 m", () => {
    const l = focusLimitsM(400, 1.2, circleOfConfusion(36, 24), 10.02);
    expect(l.nearM).toBeCloseTo(9.99919, 4);
    expect(l.farM).toBeCloseTo(10.0409, 4);
    expect(formatInFocus(l.nearM, l.farM)).toBe("from 10.00 m to 10.04 m");
  });
  it("near 99.96 and far 100.4 print as 100.0 m and 100.4 m, not 100 m twice", () => {
    expect(formatInFocus(99.96, 100.4)).toBe("from 100.0 m to 100.4 m");
    expect(formatInFocus(9.5, 10.5)).toBe("from 9.50 m to 10.50 m");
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

describe("camera exposure read-out and notes", () => {
  it("how the metered average sits against 18% grey: +0.0 stops on it, else over or under to one decimal", () => {
    expect(formatExposureOffset(0)).toBe("+0.0 stops");
    expect(formatExposureOffset(-0.04)).toBe("+0.0 stops");
    expect(formatExposureOffset(0.049)).toBe("+0.0 stops");
    expect(formatExposureOffset(1.26)).toBe("1.3 stops over");
    expect(formatExposureOffset(-2)).toBe("2.0 stops under");
    expect(formatExposureOffset(1)).toBe("1.0 stop over");
    expect(formatExposureOffset(-0.96)).toBe("1.0 stop under");
  });
  it("Auto's clamping note, too bright: the stops still over at ISO 50 and the ND that would do it", () => {
    expect(autoIsoNote(-4.3, 50, 0)).toBe("Still 4.3 stops over at ISO 50. Close the aperture or add ND (ND 4.3 would do it).");
    // On top of the ND already in.
    expect(autoIsoNote(-2.04, 50, 1)).toBe("Still 2.0 stops over at ISO 50. Close the aperture or add ND (ND 3.0 would do it).");
    // More than the ND range holds.
    expect(autoIsoNote(-12.2, 50, 0)).toBe("Still 12.2 stops over at ISO 50. Close the aperture and add ND (ND 10 alone is not enough).");
  });
  it("Auto's clamping note, too dark with no ND: the stops still under at ISO 25600 and what to change", () => {
    expect(autoIsoNote(2, 25600, 0)).toBe("Still 2.0 stops under at ISO 25600. Open the aperture, lengthen the shutter or add light.");
    expect(autoIsoNote(1, 25600, 0)).toBe("Still 1.0 stop under at ISO 25600. Open the aperture, lengthen the shutter or add light.");
  });
  it("Auto's clamping note, too dark with ND in that covers the shortfall: remove that much ND first", () => {
    expect(autoIsoNote(2, 25600, 3)).toBe("Still 2.0 stops under at ISO 25600. Remove ND (2.0 of your 3.0 stops would do it).");
    expect(autoIsoNote(3, 25600, 3)).toBe("Still 3.0 stops under at ISO 25600. Remove the ND (all 3.0 stops would do it).");
    expect(autoIsoNote(0.98, 25600, 1)).toBe("Still 1.0 stop under at ISO 25600. Remove the ND (all 1.0 stop would do it).");
  });
  it("Auto's clamping note, too dark with less ND in than the shortfall: remove it, then what else to change", () => {
    expect(autoIsoNote(4.2, 25600, 3)).toBe("Still 4.2 stops under at ISO 25600. Remove the ND and you are still 1.2 stops under: open the aperture, lengthen the shutter or add light.");
    expect(autoIsoNote(1.5, 25600, 0.5)).toBe("Still 1.5 stops under at ISO 25600. Remove the ND and you are still 1.0 stop under: open the aperture, lengthen the shutter or add light.");
  });
  it("no note when Auto was not clamped, or by under a twentieth of a stop (it shows as 0.0)", () => {
    expect(autoIsoNote(0, 800, 0)).toBeNull();
    expect(autoIsoNote(-0.04, 50, 0)).toBeNull();
    expect(autoIsoNote(0.04, 25600, 0)).toBeNull();
  });
  it("Copy to viewer's note when the camera is beyond the viewer's range", () => {
    expect(viewerCopyNote(27.34, 24)).toBe("The viewer's exposure stops at 24.0 EV: set to 24.0, the camera is at 27.3.");
    expect(viewerCopyNote(-8.15, -6)).toBe("The viewer's exposure stops at -6.0 EV: set to -6.0, the camera is at -8.2.");
  });
});
