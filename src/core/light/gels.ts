import { kelvinToLightRgb, kelvinToLinearRgb, MAX_KELVIN, MIN_KELVIN, type LinearRgb } from './kelvin'
import { luminanceOf } from './luminance'

/**
 * Coloured gels on lights (owner request, M3 checkpoint 2). A gel filters the light: it tints it and dims it by what it lets through.
 *
 * - A colour-correction gel (CTO, CTB) shifts the colour temperature by a fixed number of mireds (1e6 / K), and lets through a fixed fraction.
 * - A colour gel (named or custom) is an sRGB colour; converted to linear RGB it multiplies the light channel by channel, so what it lets
 *   through is its Rec. 709 luminance. White is a clear gel; black stops the light.
 */
export const GELS = [
  { id: 'cto-quarter', label: '¼ CTO', mired: 42, transmission: 0.81 },
  { id: 'cto-half', label: '½ CTO', mired: 81, transmission: 0.73 },
  { id: 'cto-full', label: 'Full CTO', mired: 159, transmission: 0.55 },
  { id: 'ctb-quarter', label: '¼ CTB', mired: -30, transmission: 0.69 },
  { id: 'ctb-half', label: '½ CTB', mired: -68, transmission: 0.52 },
  { id: 'ctb-full', label: 'Full CTB', mired: -131, transmission: 0.36 },
  { id: 'plus-green', label: 'Plus Green', color: '#c8f0b4' },
  { id: 'minus-green', label: 'Minus Green', color: '#f0c3e6' },
  { id: 'red', label: 'Red', color: '#e0202a' },
  { id: 'amber', label: 'Amber', color: '#ffb347' },
  { id: 'yellow', label: 'Yellow', color: '#ffe45c' },
  { id: 'green', label: 'Green', color: '#2fb84a' },
  { id: 'cyan', label: 'Cyan', color: '#3fd0e0' },
  { id: 'blue', label: 'Blue', color: '#2f5fe0' },
  { id: 'lavender', label: 'Lavender', color: '#b9a6e8' },
  { id: 'magenta', label: 'Magenta', color: '#e0309c' },
] as const

export type GelEntry = (typeof GELS)[number]
export type GelId = GelEntry['id']
/**
 * The catalogue ids as the non-empty tuple `z.enum` takes. `map` returns a plain `GelId[]`, so the type says less than is true; `GELS` is a
 * non-empty literal (its first id is 'cto-quarter'), so the tuple type is sound, and the catalogue test pins every id in order.
 */
export const GEL_IDS = GELS.map((g) => g.id) as unknown as readonly [GelId, ...GelId[]]

/** The gel on a light. A custom colour is `#rrggbb` (sRGB). */
export type Gel = { kind: 'none' } | { kind: 'named'; id: GelId } | { kind: 'custom'; color: string }

export const NO_GEL: Gel = Object.freeze({ kind: 'none' }) as Gel

const WHITE: LinearRgb = { r: 1, g: 1, b: 1 }

/** The catalogue entry of a named gel; undefined for an unknown id (which validation rejects). */
export function gelEntry(id: GelId): GelEntry | undefined {
  return GELS.find((g) => g.id === id)
}

/** One sRGB-encoded channel (0..1) to linear (IEC 61966-2-1). */
function decode(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

/** One linear channel to sRGB-encoded (0..1), clamped to 0..1. */
function encode(v: number): number {
  const c = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0))
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

/** `#rrggbb` (sRGB) to linear RGB in 0..1. A malformed colour reads as white (validation rejects it before it is stored). */
export function srgbHexToLinear(hex: string): LinearRgb {
  const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex)
  if (!m) return { ...WHITE }
  return { r: decode(parseInt(m[1]!, 16) / 255), g: decode(parseInt(m[2]!, 16) / 255), b: decode(parseInt(m[3]!, 16) / 255) }
}

/** Linear RGB (each channel clamped to 0..1) to `#rrggbb` (sRGB). */
export function linearToSrgbHex(c: LinearRgb): string {
  const hex = (v: number) => Math.round(encode(v) * 255).toString(16).padStart(2, '0')
  return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`
}

function clampKelvin(k: number): number {
  return Math.min(MAX_KELVIN, Math.max(MIN_KELVIN, k))
}

/**
 * What a gel does to a light of `kelvin`: the temperature to colour it by, and a linear multiplier whose Rec. 709 luminance is the gel's
 * transmission. A colour-correction gel gives `1e6 / (1e6 / kelvin + shift)` clamped to 2000..10000 K (a shift past zero mireds is the hot
 * end), and a grey filter of its transmission; a colour gel keeps the temperature and filters by its linear colour; none changes nothing.
 */
export function gelFilter(kelvin: number, gel: Gel): { kelvin: number; filter: LinearRgb } {
  if (gel.kind === 'custom') return { kelvin, filter: srgbHexToLinear(gel.color) }
  const entry = gel.kind === 'named' ? gelEntry(gel.id) : undefined
  if (!entry) return { kelvin, filter: { ...WHITE } }
  if ('color' in entry) return { kelvin, filter: srgbHexToLinear(entry.color) }
  const mired = 1e6 / kelvin + entry.mired
  const shifted = mired > 0 ? clampKelvin(1e6 / mired) : MAX_KELVIN
  const t = entry.transmission
  return { kelvin: shifted, filter: { r: t, g: t, b: t } }
}

/** The fraction of the light a gel lets through: 1 for none, the catalogue's figure for CTO/CTB, the luminance of a colour gel's linear colour. */
export function gelTransmission(gel: Gel): number {
  if (gel.kind === 'none') return 1
  if (gel.kind === 'named') {
    const entry = gelEntry(gel.id)
    if (entry && 'transmission' in entry) return entry.transmission
  }
  const f = gelFilter(MAX_KELVIN, gel).filter
  return Math.min(1, luminanceOf(f.r, f.g, f.b))
}

/** What a gel is called in the settings: "None", the catalogue label, or "Custom". */
export function gelLabel(gel: Gel): string {
  if (gel.kind === 'none') return 'None'
  if (gel.kind === 'custom') return 'Custom'
  return gelEntry(gel.id)?.label ?? 'None'
}

/**
 * The colour of a gelled light at full brightness (largest channel 1), which a display can show: for the light's helper and its beam on the
 * plan. A gel that stops every channel (black) has no hue: the light's own colour is shown instead, so its helper stays visible.
 */
export function gelTint(kelvin: number, gel: Gel): LinearRgb {
  const { kelvin: k, filter } = gelFilter(kelvin, gel)
  const c = kelvinToLinearRgb(k)
  const r = c.r * filter.r
  const g = c.g * filter.g
  const b = c.b * filter.b
  const m = Math.max(r, g, b)
  if (!(m > 0)) return kelvinToLinearRgb(kelvin)
  return { r: r / m, g: g / m, b: b / m }
}

/**
 * The linear colour to give a gelled light: the luminance-1 colour of the temperature the gel gives (`kelvinToLightRgb`) times its filter.
 * A colour-correction gel's grey filter dims the stated output by exactly its transmission; a colour gel by the luminance of the product
 * (its transmission exactly on a white light).
 */
export function gelledLightRgb(kelvin: number, gel: Gel): LinearRgb {
  const { kelvin: k, filter } = gelFilter(kelvin, gel)
  const c = kelvinToLightRgb(k)
  return { r: c.r * filter.r, g: c.g * filter.g, b: c.b * filter.b }
}

/**
 * The swatch shown beside the gel in a light's settings: a colour gel's own colour; for CTO/CTB the gel's own hue, the shifted temperature's
 * colour divided channel by channel by the light's (at full brightness), so a CTB reads blue and a CTO orange on any light. Null for none.
 */
export function gelSwatchHex(kelvin: number, gel: Gel): string | null {
  if (gel.kind === 'none') return null
  if (gel.kind === 'custom') return gel.color.toLowerCase()
  const entry = gelEntry(gel.id)
  if (entry && 'color' in entry) return entry.color
  const from = kelvinToLinearRgb(kelvin)
  const to = kelvinToLinearRgb(gelFilter(kelvin, gel).kelvin)
  const ratio = (a: number, b: number) => (b > 0 ? a / b : 0)
  const r = ratio(to.r, from.r)
  const g = ratio(to.g, from.g)
  const b = ratio(to.b, from.b)
  const m = Math.max(r, g, b)
  return m > 0 ? linearToSrgbHex({ r: r / m, g: g / m, b: b / m }) : '#ffffff'
}

/**
 * The fraction of a light's photometric output that comes through its gel, as rendered: the Rec. 709 luminance of `gelledLightRgb` (whose
 * ungelled colour has luminance 1). Exactly the transmission for CTO/CTB; for a colour gel it depends on the light's colour (a red gel passes
 * more of a tungsten light than of white light), and equals the gel's own transmission on a white light. For readings such as the beam centre.
 */
export function gelOutputFactor(kelvin: number, gel: Gel): number {
  const c = gelledLightRgb(kelvin, gel)
  return luminanceOf(c.r, c.g, c.b)
}
