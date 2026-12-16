import assert from 'node:assert/strict'
import test from 'node:test'
import { displayAddress, emptyAddress, localizedAddress, LatestAddressRequest, lookupAdministrativeAddress, matchProvince, matchWard } from '../src/features/places/administrativeAddress.ts'
import { matchesSearch } from '../src/shared/search.ts'

const provinces = [{ code: 79, name: 'Thành phố Hồ Chí Minh' }, { code: 1, name: 'Thành phố Hà Nội' }]
const wards = [{ code: 26734, name: 'Phường Bến Thành' }, { code: 26700, name: 'Đặc khu Côn Đảo' }]
const feature = (province, ward, type = 'locality') => ({ geometry: { coordinates: [106.69, 10.77] }, properties: { context: { region: { name: province }, [type]: { name: ward } } } })
const response = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }

test('Photon bare district must match exactly one current ward in the province', () => {
  const item = feature('Hồ Chí Minh', 'Bến Thành')
  item.properties.provider = 'photon'
  assert.equal(matchWard([item], wards)?.code, 26734)
  assert.equal(matchWard([item], [...wards, {code: 99, name: 'Xã Bến Thành'}]), undefined)
  item.properties.context.locality.name = 'Quận 1'
  assert.equal(matchWard([item], wards), undefined)
})

test('localized address reuses exact administrative suffix without duplicating it or rewriting translations', () => {
  const reference = { province_code: '79', province_name: 'Thành phố Hồ Chí Minh', ward_code: '26734', ward_name: 'Phường Bến Thành', detail: '12 Example St' }
  const full = displayAddress(reference)
  assert.deepEqual(localizedAddress(full, reference), reference)
  assert.equal(displayAddress(localizedAddress(full, reference)), full)
  const translated = '12 Example St, Ben Thanh Ward, Ho Chi Minh City'
  assert.deepEqual(localizedAddress(translated, reference), emptyAddress(translated))
  assert.deepEqual(localizedAddress('Old free-text address'), emptyAddress('Old free-text address'))
})

test('pin lookup fills street detail together with current province and ward', async t => {
  const item = feature('Hồ Chí Minh', 'Phường Bến Thành')
  item.properties.detail = '12 Example St'
  t.mock.method(globalThis, 'fetch', async url => response(url.includes('/reverse?') ? { features: [item] } : url.endsWith('/p/') ? provinces : { wards }))
  const applied = []
  await lookupAdministrativeAddress({ lat: 10.77, lng: 106.69 }, new LatestAddressRequest().start(), value => applied.push(value))
  assert.equal(applied.at(-1).detail, '12 Example St')
  assert.equal(applied.at(-1).ward_code, '26734')
})

test('matches exact current units, normalized accents, and special zones', () => {
  assert.equal(matchProvince([feature('Ho Chi Minh', '')], provinces)?.code, 79)
  assert.equal(matchProvince([feature('  Thành  phố Hồ Chí Minh  ', '')], provinces)?.code, 79)
  assert.equal(matchWard([feature('', 'Phường Bến Thành')], wards)?.code, 26734)
  assert.equal(matchWard([feature('', 'Đặc khu Côn Đảo')], wards)?.code, 26700)
  assert.equal(displayAddress({ ...emptyAddress('12 Example St'), province_name: provinces[0].name, ward_name: wards[0].name }), '12 Example St, Phường Bến Thành, Thành phố Hồ Chí Minh')
})
test('never guesses from districts, bare localities, ambiguous or obsolete names', () => {
  for (const item of [feature('', 'Quận Bến Thành'), feature('', 'Bến Thành'), feature('', 'Phường Bến Nghé'), feature('', 'Phường Bến Thành', 'district')]) {
    assert.equal(matchWard([item], wards), undefined)
  }
  assert.equal(matchProvince([feature('Bình Dương', '')], provinces), undefined)
  assert.equal(matchWard([feature('', 'Phường Bến Thành')], [...wards, { code: 99, name: 'Xã Bến Thành' }]), undefined)
})
test('loads wards for the matched province and returns its exact codes', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url)
    if (url.includes('/reverse?')) { assert.ok(url.startsWith('/admin/geocoding/reverse?'));  return response({ features: [feature('Hồ Chí Minh', 'Phường Bến Thành')] }) }
    return response(url.endsWith('/p/') ? provinces : { wards })
  })
  const applied = []
  await lookupAdministrativeAddress({ lat: 10.77, lng: 106.69 }, new LatestAddressRequest().start(), value => applied.push(value))
  assert.equal(applied[0].province_code, '79')
  assert.equal(applied[0].ward_code, null)
  assert.equal(applied.at(-1).ward_code, '26734')
  assert.ok(calls.some(url => url.endsWith('/p/79?depth=2')))
})
test('a late reverse response for A cannot overwrite B', async t => {
  const a = deferred()
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/reverse?')) return new URL(url, 'http://localhost').searchParams.get('lat') === '10' ? a.promise : response({ features: [feature('Hà Nội', 'Phường Ba Đình')] })
    return response(url.endsWith('/p/') ? provinces : { wards: [{ code: 4, name: 'Phường Ba Đình' }] })
  })
  const latest = new LatestAddressRequest(), applied = []
  const old = lookupAdministrativeAddress({ lat: 10, lng: 106 }, latest.start(), value => applied.push(value))
  await lookupAdministrativeAddress({ lat: 21, lng: 105 }, latest.start(), value => applied.push(value))
  a.resolve(response({ features: [feature('Hồ Chí Minh', 'Phường Bến Thành')] }))
  await old
  assert.ok(applied.every(value => value.province_code === '1'))
  assert.equal(applied.at(-1).ward_code, '4')
})
test('manual selection invalidates a pending ward response', async t => {
  const slow = deferred(), started = deferred()
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/reverse?')) return response({ features: [feature('Hồ Chí Minh', 'Phường Bến Thành')] })
    if (url.endsWith('/p/')) return response(provinces)
    started.resolve(); return slow.promise
  })
  const latest = new LatestAddressRequest(), applied = []
  const pending = lookupAdministrativeAddress({ lat: 10, lng: 106 }, latest.start(), value => applied.push(value))
  await started.promise
  latest.cancel()
  applied.push({ province_code: '1', ward_code: '4' })
  slow.resolve(response({ wards }))
  await pending
  assert.deepEqual(applied.at(-1), { province_code: '1', ward_code: '4' })
})
test('province-only and failed lookup do not silently select a ward', async t => {
  const applied = []
  t.mock.method(globalThis, 'fetch', async url => response(url.includes('/reverse?') ? { features: [feature('Hồ Chí Minh', 'Quận 1')] } : url.endsWith('/p/') ? provinces : { wards }))
  const message = await lookupAdministrativeAddress({ lat: 10, lng: 106 }, new LatestAddressRequest().start(), value => applied.push(value))
  assert.equal(applied.at(-1).ward_code, null)
  assert.match(message, /thủ công/)
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 429 }))
  await assert.rejects(lookupAdministrativeAddress({ lat: 10, lng: 106 }, new LatestAddressRequest().start(), () => assert.fail('No match on error')), /giới hạn/)
})
test('list searches ignore accents/case and support multiple words', () => {
  assert.ok(matchesSearch('TIENG viet', 'vi', 'Tiếng Việt'))
  assert.ok(matchesSearch('ben thanh', 'Chợ Bến Thành'))
  assert.ok(!matchesSearch('missing', 'Tiếng Việt'))
})
