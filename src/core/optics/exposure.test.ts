import { describe, it, expect } from "vitest";
import { EXPOSURE_CONSTANT, MAX_EV, MIN_EV, autoIso, cameraEv100, nearestRealIso, THIRD_STOP_ISOS, cameraExposureScale, evForAverageLuminance, exposureScale, isoForEv, meteredEv100, shutterSeconds, stopsFromMidGrey, viewerEvFor } from "./exposure";

describe("exposure", () => {
  it("uses the handheld-meter constant 0.694", () => {
    expect(EXPOSURE_CONSTANT).toBe(0.694);
  });
  it("follows the EV definition: 1 / (0.694 * 2^EV)", () => {
    expect(exposureScale(0)).toBeCloseTo(1 / 0.694, 9);
    expect(exposureScale(8)).toBeCloseTo(1 / (0.694 * 256), 12);
    expect(exposureScale(1)).toBeCloseTo(exposureScale(0) / 2, 9);
  });
  it("a luminance a K = 12.5 reflected-light meter reads as EV (0.125 * 2^EV nits) is rendered at 18%", () => {
    for (const ev of [0, 8, 15]) expect(0.125 * 2 ** ev * exposureScale(ev)).toBeCloseTo(0.18, 3);
  });
  it("auto exposure targets 18% with the same constant: log2(nits / (0.18 * 0.694))", () => {
    expect(evForAverageLuminance(0.18 * 0.694 * 2 ** 10)).toBeCloseTo(10, 12);
  });
  it("auto exposure lands the average on 18% grey", () => {
    for (const L of [0.5, 40, 5000])
      expect(L * exposureScale(evForAverageLuminance(L))).toBeCloseTo(0.18, 6);
  });
  it("allows -6 to 24, which holds every M1 exposure (-6 to 20 at the constant 1.2) moved by log2(1.2 / 0.694) = 0.79", () => {
    expect([MIN_EV, MAX_EV]).toEqual([-6, 24]);
    expect(MIN_EV).toBeLessThanOrEqual(-6 + Math.log2(1.2 / 0.694));
    expect(MAX_EV).toBeGreaterThanOrEqual(20 + Math.log2(1.2 / 0.694));
  });
  it("clamps to the allowed range", () => {
    expect(evForAverageLuminance(0)).toBe(-6);
    expect(evForAverageLuminance(1e12)).toBe(24);
  });
  it("stays finite for invalid input", () => {
    expect(evForAverageLuminance(-3)).toBe(-6);
    expect(evForAverageLuminance(NaN)).toBe(-6);
    expect(evForAverageLuminance(Infinity)).toBe(24);
    expect(Number.isFinite(exposureScale(NaN))).toBe(true);
    expect(Number.isFinite(exposureScale(Infinity))).toBe(true);
    expect(Number.isFinite(exposureScale(-Infinity))).toBe(true);
    expect(exposureScale(1000)).toBe(exposureScale(24));
    expect(exposureScale(-1000)).toBe(exposureScale(-6));
  });
});

describe("camera exposure", () => {
  it("shutterSeconds is angle / (360 * fps)", () => {
    expect(shutterSeconds(180, 24)).toBeCloseTo(1 / 48, 12);
    expect(shutterSeconds(90, 25)).toBeCloseTo(1 / 100, 12);
    expect(shutterSeconds(360, 1)).toBe(1);
  });
  it("cameraEv100(2.8, 1/48, 800, 0) is 5.5558", () => {
    expect(cameraEv100(2.8, 1 / 48, 800, 0)).toBeCloseTo(5.5558, 4);
  });
  it("one stop of ND adds 1 EV and doubling the ISO subtracts 1", () => {
    const base = cameraEv100(4, 1 / 50, 200, 0);
    expect(cameraEv100(4, 1 / 50, 200, 1)).toBeCloseTo(base + 1, 12);
    expect(cameraEv100(4, 1 / 50, 400, 0)).toBeCloseTo(base - 1, 12);
    expect(cameraEv100(4, 1 / 50, 100, 0)).toBeCloseTo(Math.log2(16 * 50), 12);
  });
  it("isoForEv inverts cameraEv100 in ISO", () => {
    for (const iso of [50, 100, 800, 3200, 25600])
      for (const nd of [0, 2]) {
        const ev = cameraEv100(2.8, 1 / 48, iso, nd);
        const r = isoForEv(ev, 2.8, 1 / 48, nd);
        expect(r.iso).toBeCloseTo(iso, 6);
        expect(r.clampedStops).toBe(0);
      }
  });
  it("isoForEv clamps to 50..25600 and reports the stops left over: positive too dark, negative too bright", () => {
    const dark = isoForEv(cameraEv100(2.8, 1 / 48, 25600, 0) - 2, 2.8, 1 / 48, 0);
    expect(dark.iso).toBe(25600);
    expect(dark.clampedStops).toBeCloseTo(2, 9);
    const bright = isoForEv(cameraEv100(2.8, 1 / 48, 50, 0) + 3, 2.8, 1 / 48, 0);
    expect(bright.iso).toBe(50);
    expect(bright.clampedStops).toBeCloseTo(-3, 9);
  });
  it("isoForEv returns finite values for NaN, zero and infinite inputs: NaN gives ISO 100, an unbounded wish gives the nearest limit", () => {
    for (const r of [isoForEv(NaN, 2.8, 1 / 48, 0), isoForEv(10, NaN, 1 / 48, 0), isoForEv(10, 2.8, 0, 0), isoForEv(10, 2.8, Infinity, 0), isoForEv(Infinity, 2.8, 1 / 48, 0), isoForEv(-Infinity, 2.8, 1 / 48, 0), isoForEv(10, 0, 0, 0)]) {
      expect(Number.isFinite(r.iso)).toBe(true);
      expect(Number.isFinite(r.clampedStops)).toBe(true);
      expect(r.iso).toBeGreaterThanOrEqual(50);
      expect(r.iso).toBeLessThanOrEqual(25600);
    }
    expect(isoForEv(NaN, 2.8, 1 / 48, 0)).toEqual({ iso: 100, clampedStops: 0 });
    expect(isoForEv(10, 2.8, 0, 0).iso).toBe(25600);
    expect(isoForEv(10, 2.8, Infinity, 0).iso).toBe(50);
  });
  it("is finite at the schema's range limits", () => {
    for (const n of [0.95, 32])
      for (const angle of [1, 360])
        for (const fps of [1, 120])
          for (const iso of [50, 25600]) {
            const ev = cameraEv100(n, shutterSeconds(angle, fps), iso, 10);
            expect(Number.isFinite(ev)).toBe(true);
            const r = isoForEv(ev, n, shutterSeconds(angle, fps), 10);
            expect(Number.isFinite(r.iso)).toBe(true);
            expect(r.iso).toBeCloseTo(iso, 4);
          }
  });
  it("cameraExposureScale is 1 / (0.694 * 2^EV100) and is not clamped to the viewer's range", () => {
    expect(cameraExposureScale(0)).toBeCloseTo(1 / 0.694, 12);
    expect(cameraExposureScale(10)).toBeCloseTo(1 / (0.694 * 1024), 15);
    // Sunny daylight settings (f/16, 1/50 s, ISO 100: EV100 13.6) are inside the viewer's range; f/32 at 1/8000 s ISO 50 with ND 3 is EV100 27 and is not.
    const bright = cameraEv100(32, 1 / 8000, 50, 3);
    expect(bright).toBeGreaterThan(MAX_EV);
    expect(cameraExposureScale(bright)).toBeCloseTo(1 / (0.694 * 2 ** bright), 20);
    expect(cameraExposureScale(bright)).toBeLessThan(exposureScale(bright));
    const dark = cameraEv100(0.95, 1, 25600, 0);
    expect(dark).toBeLessThan(MIN_EV);
    expect(cameraExposureScale(dark) / (1 / (0.694 * 2 ** dark))).toBeCloseTo(1, 12);
    expect(cameraExposureScale(dark)).toBeGreaterThan(exposureScale(dark));
  });
  it("cameraExposureScale is finite and positive over the schema's whole range (EV100 about -8.2 to +36.4)", () => {
    const lo = cameraEv100(0.95, shutterSeconds(360, 1), 25600, 0);
    const hi = cameraEv100(32, shutterSeconds(1, 120), 50, 10);
    expect(lo).toBeCloseTo(-8.15, 1);
    expect(hi).toBeCloseTo(36.4, 1);
    for (const ev of [lo, hi]) {
      const s = cameraExposureScale(ev);
      expect(Number.isFinite(s)).toBe(true);
      expect(s).toBeGreaterThan(0);
    }
  });
  it("cameraExposureScale reads NaN as EV 0 and keeps infinities finite (bounded at 128 stops either way)", () => {
    expect(cameraExposureScale(NaN)).toBe(cameraExposureScale(0));
    expect(cameraExposureScale(Infinity)).toBe(cameraExposureScale(128));
    expect(cameraExposureScale(-Infinity)).toBe(cameraExposureScale(-128));
    expect(cameraExposureScale(Infinity)).toBeGreaterThan(0);
    expect(Number.isFinite(cameraExposureScale(-Infinity))).toBe(true);
  });
});

describe("camera Auto (one reading sets the ISO)", () => {
  it("meteredEv100 is evForAverageLuminance without the viewer's clamp: log2(nits / (0.18 * 0.694))", () => {
    expect(meteredEv100(0.18 * 0.694 * 2 ** 10)).toBeCloseTo(10, 12);
    // The 18% ground under 100 000 lux from straight above: 5730 nits, EV100 15.485.
    expect(meteredEv100((100_000 * 0.18) / Math.PI)).toBeCloseTo(15.485, 3);
    // Beyond the viewer's range either way: not clamped.
    expect(meteredEv100(0.18 * 0.694 * 2 ** 30)).toBeCloseTo(30, 12);
    expect(meteredEv100(0.18 * 0.694 * 2 ** -9)).toBeCloseTo(-9, 12);
  });
  it("meteredEv100 is null for no light, negative, NaN or infinite luminance: never a reading", () => {
    for (const nits of [0, -1, NaN, Infinity]) expect(meteredEv100(nits)).toBeNull();
  });
  it("autoIso picks the real third-stop ISO nearest the one that lands the average on 18%, within 1/6 stop of grey (live-fields design, rule 3)", () => {
    const t = shutterSeconds(180, 24);
    const r = autoIso(40, 2.8, t, 0)!;
    const exact = isoForEv(meteredEv100(40)!, 2.8, t, 0).iso;
    expect(r.clampedStops).toBe(0);
    expect(r.ev100).toBe(meteredEv100(40));
    expect(THIRD_STOP_ISOS).toContain(r.iso);
    expect(Math.abs(Math.log2(r.iso / exact))).toBeLessThanOrEqual(1 / 6 + 1e-9);
    expect(Math.abs(stopsFromMidGrey(40, cameraEv100(2.8, t, r.iso, 0)))).toBeLessThanOrEqual(1 / 6 + 1e-9);
  });
  it("nearestRealIso: the third-stop ISO nearest in stops; 447 is 400, 460 is 500; the ends stay", () => {
    expect(THIRD_STOP_ISOS).toEqual([50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800, 16000, 20000, 25600]);
    expect(nearestRealIso(447)).toBe(400);
    expect(nearestRealIso(460)).toBe(500);
    expect(nearestRealIso(50)).toBe(50);
    expect(nearestRealIso(25600)).toBe(25600);
  });
  it("autoIso at the clamp ends still says how far it is clamped", () => {
    const t = shutterSeconds(180, 24);
    const dark = autoIso(1e-6, 2.8, t, 0)!;
    expect(dark.iso).toBe(25600);
    expect(dark.clampedStops).toBeGreaterThan(0);
  });
  it("autoIso clamps: a sunlit 18% ground at f/1.4, 180 degrees, 24 fps, no ND needs ISO 0.2, so ISO 50 and 7.9 stops over", () => {
    const t = shutterSeconds(180, 24);
    const r = autoIso((100_000 * 0.18) / Math.PI, 1.4, t, 0)!;
    expect(r.iso).toBe(50);
    expect(r.clampedStops).toBeCloseTo(-7.929, 3);
    // How far over it still is at ISO 50, as the read-out computes it.
    expect(stopsFromMidGrey((100_000 * 0.18) / Math.PI, cameraEv100(1.4, t, 50, 0))).toBeCloseTo(-r.clampedStops, 9);
  });
  it("autoIso is null with no reading", () => {
    expect(autoIso(0, 2.8, 1 / 48, 0)).toBeNull();
    expect(autoIso(NaN, 2.8, 1 / 48, 0)).toBeNull();
  });
  it("stopsFromMidGrey: one stop over when the exposed average is 0.36, one under at 0.09", () => {
    expect(stopsFromMidGrey(0.36 / cameraExposureScale(12), 12)).toBeCloseTo(1, 12);
    expect(stopsFromMidGrey(0.09 / cameraExposureScale(-7), -7)).toBeCloseTo(-1, 12);
  });
});

describe("copying a camera's exposure to the viewer", () => {
  it("is the camera's EV100 inside the viewer's -6 to 24, and clamped outside it", () => {
    expect(viewerEvFor(13.3)).toEqual({ ev: 13.3, clamped: false });
    expect(viewerEvFor(-6)).toEqual({ ev: -6, clamped: false });
    expect(viewerEvFor(24)).toEqual({ ev: 24, clamped: false });
    expect(viewerEvFor(27.3)).toEqual({ ev: 24, clamped: true });
    expect(viewerEvFor(-8.15)).toEqual({ ev: -6, clamped: true });
  });
  it("inside the range the two views get the same multiplier", () => {
    for (const ev of [-6, 0, 15.485, 24]) expect(exposureScale(viewerEvFor(ev).ev)).toBeCloseTo(cameraExposureScale(ev), 15);
  });
});
