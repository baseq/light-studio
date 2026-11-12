/** Test helper: a Radiance .hdr (RLE, literal runs) whose pixel at (x, y) is `pixel(x, y)`, linear RGB. Width must be 8..32767. */
export function makeHdr(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): ArrayBuffer {
  const header = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`)
  const rows: number[] = []
  for (let y = 0; y < height; y++) {
    const planes: number[][] = [[], [], [], []]
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y)
      const max = Math.max(r, g, b)
      if (max < 1e-32) {
        planes.forEach((p) => p.push(0))
        continue
      }
      const e = Math.ceil(Math.log2(max + 1e-12))
      const scale = 256 / 2 ** e
      planes[0]!.push(Math.min(255, Math.floor(r * scale)))
      planes[1]!.push(Math.min(255, Math.floor(g * scale)))
      planes[2]!.push(Math.min(255, Math.floor(b * scale)))
      planes[3]!.push(e + 128)
    }
    rows.push(2, 2, width >> 8, width & 255)
    for (const plane of planes) for (let i = 0; i < width; i += 128) {
      const run = plane.slice(i, i + 128)
      rows.push(run.length, ...run)
    }
  }
  const out = new Uint8Array(header.length + rows.length)
  out.set(header)
  out.set(rows, header.length)
  return out.buffer
}

/** Test helper: an uncompressed, scanline OpenEXR (float R, G, B) whose file row y (0 is the top of the image) holds `pixel(x, y)`. */
export function makeExr(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): ArrayBuffer {
  const bytes: number[] = []
  const u32 = (v: number) => bytes.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255)
  const str = (s: string) => bytes.push(...new TextEncoder().encode(s), 0)
  const f32 = (v: number) => {
    const b = new Uint8Array(new Float32Array([v]).buffer)
    bytes.push(...b)
  }
  const attr = (name: string, type: string, body: () => void) => {
    str(name)
    str(type)
    const sizeAt = bytes.length
    u32(0)
    const start = bytes.length
    body()
    const size = bytes.length - start
    bytes[sizeAt] = size & 255
    bytes[sizeAt + 1] = (size >> 8) & 255
  }
  bytes.push(0x76, 0x2f, 0x31, 0x01)
  u32(2) // version 2, scanline
  attr('channels', 'chlist', () => {
    for (const c of ['B', 'G', 'R']) {
      str(c)
      u32(2) // FLOAT
      u32(0) // pLinear + reserved
      u32(1)
      u32(1)
    }
    bytes.push(0)
  })
  attr('compression', 'compression', () => bytes.push(0))
  attr('dataWindow', 'box2i', () => [0, 0, width - 1, height - 1].forEach(u32))
  attr('displayWindow', 'box2i', () => [0, 0, width - 1, height - 1].forEach(u32))
  attr('lineOrder', 'lineOrder', () => bytes.push(0))
  attr('pixelAspectRatio', 'float', () => f32(1))
  attr('screenWindowCenter', 'v2f', () => {
    f32(0)
    f32(0)
  })
  attr('screenWindowWidth', 'float', () => f32(1))
  bytes.push(0)
  const lineSize = 8 + width * 12
  const tableAt = bytes.length
  const dataStart = tableAt + height * 8
  for (let y = 0; y < height; y++) {
    u32(dataStart + y * lineSize)
    u32(0)
  }
  for (let y = 0; y < height; y++) {
    u32(y)
    u32(width * 12)
    for (const channel of [2, 1, 0]) for (let x = 0; x < width; x++) f32(pixel(x, y)[channel] as number)
  }
  return new Uint8Array(bytes).buffer
}
