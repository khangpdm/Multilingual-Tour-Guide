import assert from 'node:assert/strict'
import test from 'node:test'
import { boundaryAreaKm2, boundaryBounds, boundaryError, boundsRing, validBounds } from '../src/features/places/zoneGeometry.ts'

const box = [106.69, 10.77, 106.71, 10.79]
const ring = boundsRing(box)

test('a valid bounding box yields a closed region and retains its bounds', () => {
  assert.equal(boundaryError(ring), '')
  assert.deepEqual(boundaryBounds(ring), box)
  assert.deepEqual(ring[0], ring.at(-1))
})

test('invalid, empty and excessive geographic bounds are rejected', () => {
  for (const bbox of [[], [0, 0, NaN, 1], [0, 0, 0, 1], [0, 0, 2, 1], [-181, 0, -180.5, 1], [0, 89.9, 0.1, 90.1]]) {
    assert.equal(validBounds(bbox), false)
    assert.deepEqual(boundsRing(bbox), [])
  }
})

test('area is stable for either vertex order and small real coordinates', () => {
  const area = boundaryAreaKm2(ring)
  assert.ok(area > 4.8 && area < 4.9)
  assert.ok(Math.abs(area - boundaryAreaKm2([...ring].reverse())) < 1e-9)
  assert.equal(boundaryError(boundsRing([106.7, 10.77, 106.70001, 10.77001])), '')
})

test('unclosed rings and duplicate vertices cannot be applied', () => {
  assert.notEqual(boundaryError(ring.slice(0, -1)), '')
  assert.notEqual(boundaryError([ring[0], ring[1], ring[2], ring[1], ring[0]]), '')
})

test('crossed boundaries and zero-area shapes are rejected', () => {
  assert.notEqual(boundaryError([[0, 0], [0.8, 0.8], [0, 0.6], [0.8, 0], [0, 0]]), '')
  assert.notEqual(boundaryError([[0, 0], [0.3, 0.3], [0.6, 0.6], [0, 0]]), '')
})

test('a concave polygon is valid and excludes its missing corner from area', () => {
  const concave = [[0, 0], [0.8, 0], [0.8, 0.4], [0.4, 0.4], [0.4, 0.8], [0, 0.8], [0, 0]]
  assert.equal(boundaryError(concave), '')
  const ratio = boundaryAreaKm2(concave) / boundaryAreaKm2(boundsRing([0, 0, 0.8, 0.8]))
  assert.ok(ratio > 0.749 && ratio < 0.751)
})

test('closed polygons support 499 vertices but reject more', () => {
  const points = count => {
    const vertices = Array.from({ length: count }, (_, index) => [106.7 + Math.cos(index / count * 2 * Math.PI) * 0.01, 10.77 + Math.sin(index / count * 2 * Math.PI) * 0.01])
    return [...vertices, vertices[0]]
  }
  assert.equal(boundaryError(points(499)), '')
  assert.notEqual(boundaryError(points(500)), '')
})
