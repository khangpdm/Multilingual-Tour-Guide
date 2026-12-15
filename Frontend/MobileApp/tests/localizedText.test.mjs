import assert from 'node:assert/strict';
import test from 'node:test';
import { getLocalizedText } from '../src/utils/localizedText.ts';

test('uses the chosen translation and changes immediately with language', () => {
  const names = { en: 'Museum', ko: '박물관', vi: 'Bảo tàng' };
  assert.equal(getLocalizedText(names, 'ko'), '박물관');
  assert.equal(getLocalizedText(names, 'vi'), 'Bảo tàng');
  assert.equal(getLocalizedText(names, 'en'), 'Museum');
});

test('missing, null and blank translations fall back to English then Vietnamese', () => {
  for (const ko of [undefined, null, '', '   ']) {
    assert.equal(getLocalizedText({ ko, en: 'Museum', vi: 'Bảo tàng' }, 'ko'), 'Museum');
    assert.equal(getLocalizedText({ ko, en: ' ', vi: 'Bảo tàng' }, 'ko'), 'Bảo tàng');
  }
});

test('regional locales and offline data with only one language remain visible', () => {
  assert.equal(getLocalizedText({ ko: '박물관', en: 'Museum' }, 'ko-KR'), '박물관');
  assert.equal(getLocalizedText({ ja: '博物館' }, 'ko'), '博物館');
});

test('legacy text and entirely missing fields are handled without inventing content', () => {
  assert.equal(getLocalizedText('Museum', 'ko'), 'Museum');
  for (const value of [null, undefined, {}, { en: '', vi: null }]) {
    assert.equal(getLocalizedText(value, 'ko'), '');
  }
});

test('fallback never labels English content as a stored Korean translation', () => {
  const names = { en: 'Museum' };
  getLocalizedText(names, 'ko');
  assert.deepEqual(names, { en: 'Museum' });
});
