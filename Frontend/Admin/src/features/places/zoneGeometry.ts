export type Vertex = [number, number]

export function rectangle([x1, y1]: Vertex, [x2, y2]: Vertex): Vertex[] {
  return [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]
}

export function bounds(points: Vertex[]) {
  const xs = points.map(point => point[0])
  const ys = points.map(point => point[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

function orientation(a: Vertex, b: Vertex, c: Vertex) {
  const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  return Math.abs(cross) < 1e-12 ? 0 : Math.sign(cross)
}

function overlaps(a: number, b: number, c: number, d: number) {
  return Math.max(Math.min(a, b), Math.min(c, d)) <= Math.min(Math.max(a, b), Math.max(c, d))
}

export function boundaryError(ring: Vertex[]) {
  if (ring.length < 4 || ring.length > 500) return 'Chọn ít nhất 3 và tối đa 499 đỉnh.'
  const points = ring.slice(0, -1)
  if (ring.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) return 'Tọa độ chưa hợp lệ.'
  if (ring[0].toString() !== ring[ring.length - 1].toString()) return 'Đường bao cần khép kín.'
  if (new Set(points.map(p => p.toString())).size !== points.length) return 'Hai đỉnh trùng nhau. Hãy chỉnh lại vùng đã chọn.'
  const [west, south, east, north] = bounds(ring)
  if (west < -180 || east > 180 || south < -90 || north > 90 || east - west > 1 || north - south > 1) return 'Vùng chọn vượt giới hạn bản đồ hoặc rộng quá 1° mỗi chiều.'
  let area = 0
  for (let i = 0; i < points.length; i++) {
    const a = ring[i], b = ring[i + 1]
    area += (a[0] - west) * (b[1] - south) - (b[0] - west) * (a[1] - south)
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue
      const c = ring[j], d = ring[j + 1]
      if (overlaps(a[0], b[0], c[0], d[0]) && overlaps(a[1], b[1], c[1], d[1]) &&
          orientation(a,b,c) * orientation(a,b,d) <= 0 && orientation(c,d,a) * orientation(c,d,b) <= 0)
        return 'Đường bao đang tự cắt. Hãy chỉnh lại các đỉnh.'
    }
  }
  return Math.abs(area) < 1e-12 ? 'Vùng chọn cần có diện tích lớn hơn 0.' : ''
}
