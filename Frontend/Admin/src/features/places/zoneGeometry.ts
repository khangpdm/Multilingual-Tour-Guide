export type Vertex = [number, number]

export function boundsRing(bbox: number[]): Vertex[] {
  const [west, south, east, north] = bbox
  return validBounds(bbox) ? [[west, south], [east, south], [east, north], [west, north], [west, south]] : []
}

export function validBounds(bbox: number[]) {
  const [west, south, east, north] = bbox
  return bbox.length === 4 && bbox.every(Number.isFinite) && west >= -180 && east <= 180 && south >= -90 && north <= 90 && west < east && south < north && east - west <= 1 && north - south <= 1
}

export function boundaryBounds(points: Vertex[]) {
  return [Math.min(...points.map(point => point[0])), Math.min(...points.map(point => point[1])), Math.max(...points.map(point => point[0])), Math.max(...points.map(point => point[1]))]
}

function cross(a: Vertex, b: Vertex, c: Vertex) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

function onSegment(point: Vertex, a: Vertex, b: Vertex) {
  return Math.abs(cross(a, b, point)) < 1e-10 && point[0] >= Math.min(a[0], b[0]) && point[0] <= Math.max(a[0], b[0]) && point[1] >= Math.min(a[1], b[1]) && point[1] <= Math.max(a[1], b[1])
}

function intersects(a: Vertex, b: Vertex, c: Vertex, d: Vertex) {
  return onSegment(a, c, d) || onSegment(b, c, d) || onSegment(c, a, b) || onSegment(d, a, b) || (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0)
}

export function boundaryError(points: Vertex[]) {
  if (points.length < 4) return 'Chọn ít nhất 3 đỉnh để tạo ranh giới.'
  if (points.length > 500) return 'Ranh giới có tối đa 499 đỉnh.'
  if (points.some(point => !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite))) return 'Mỗi điểm cần một cặp kinh độ và vĩ độ hợp lệ.'
  const first = points[0]
  const last = points[points.length - 1]
  if (first[0] !== last[0] || first[1] !== last[1]) return 'Điểm cuối phải trùng điểm đầu để khép kín ranh giới.'
  if (!validBounds(boundaryBounds(points))) return 'Phạm vi chưa hợp lệ: mỗi chiều tối đa 1°, tọa độ phải nằm trong giới hạn bản đồ.'
  if (new Set(points.slice(0, -1).map(point => point.join(','))).size !== points.length - 1) return 'Các đỉnh ranh giới không được trùng nhau.'
  // Translate before calculating area to avoid cancellation with small geographic polygons.
  let area = 0
  for (let index = 1; index < points.length - 2; index += 1) area += cross(first, points[index], points[index + 1])
  if (Math.abs(area) < 1e-12) return 'Ranh giới cần bao quanh một vùng có diện tích lớn hơn 0.'
  for (let index = 0; index < points.length - 1; index += 1) {
    for (let other = index + 2; other < points.length - 1; other += 1) {
      if (index === 0 && other === points.length - 2) continue
      if (intersects(points[index], points[index + 1], points[other], points[other + 1])) return 'Ranh giới bị cắt chéo. Hãy di chuyển các đỉnh để đường viền không tự giao nhau.'
    }
  }
  return ''
}

export function boundaryAreaKm2(points: Vertex[]) {
  if (points.length < 4) return 0
  const origin = points[0]
  const radians = Math.PI / 180
  const latitude = points.slice(0, -1).reduce((sum, point) => sum + point[1], 0) / (points.length - 1)
  let area = 0
  for (let index = 1; index < points.length - 2; index += 1) area += cross(origin, points[index], points[index + 1])
  return Math.abs(area / 2) * (6371.0088 * radians) ** 2 * Math.cos(latitude * radians)
}
