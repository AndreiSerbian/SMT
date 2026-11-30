import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeHex, hexToRgb, rgbToHex, hsvToRgb, rgbToHsv, categoryHexes, uniqueColorForHex, computeSurcharge } from '../js/services/colorRules.js';
import { isPaidBoxCustomization, unitPriceWithSurcharge } from '../js/services/pricingService.js';

const cat = new Set(['#81d8d0', '#ffffff', '#1e3a8a']); // Tiffany, белый, синий — палитра категории
const BASE = '#81d8d0';

// ---- Правила доплаты (утверждены владельцем) ----
test('исходная конфигурация — 0%', () => assert.equal(computeSurcharge({ main: { hex: BASE }, side: { hex: BASE } }, BASE, cat).surchargePct, 0));
test('корпус на другой стандартный цвет категории, боковушка не тронута — 0%', () =>
  assert.equal(computeSurcharge({ main: { hex: '#ffffff' }, side: { hex: BASE } }, BASE, cat).surchargePct, 0));
test('корпус цвета другой категории — +10%', () => assert.equal(computeSurcharge({ main: { hex: '#ff0000' }, side: { hex: BASE } }, BASE, cat).surchargePct, 10));
test('корпус свой HEX — +10%', () => assert.equal(computeSurcharge({ main: { hex: '#123456', source: 'custom' }, side: { hex: BASE } }, BASE, cat).surchargePct, 10));
test('боковушка изменена — +10%', () => assert.equal(computeSurcharge({ main: { hex: BASE }, side: { hex: '#ffffff' } }, BASE, cat).surchargePct, 10));
test('боковушка возвращена к цвету товара — доплата снимается', () =>
  assert.equal(computeSurcharge({ main: { hex: '#ffffff' }, side: { hex: '#81D8D0' } }, BASE, cat).surchargePct, 0));
test('бант любого цвета, включая свой — 0%', () =>
  assert.equal(computeSurcharge({ main: { hex: BASE }, side: { hex: BASE }, accent: { hex: '#abcdef', source: 'custom' } }, BASE, cat).surchargePct, 0));
test('несколько платных изменений — всё равно 10%, не суммируется', () => {
  const r = computeSurcharge({ main: { hex: '#123456', source: 'custom' }, side: { hex: '#654321' } }, BASE, cat);
  assert.equal(r.surchargePct, 10);
  assert.equal(unitPriceWithSurcharge(260, r.surchargePct), 286);
});
test('pricingService: v2 читает paid, v1 — changed', () => {
  assert.equal(isPaidBoxCustomization({ main: { changed: true, paid: false }, side: { changed: false, paid: false } }), false);
  assert.equal(isPaidBoxCustomization({ main: { changed: true }, side: { changed: false } }), true);
});

// ---- Палитры ----
test('палитра категории — уникальные цвета активных товаров категории', () => {
  const s = categoryHexes([{ category_id: 1, color_hex: '#FFF000' }, { category_id: 1, color_hex: '#fff000' }, { category_id: 2, color_hex: '#000000' }, { category_id: 1, color_hex: '#111111', is_active: false }], 1);
  assert.deepEqual([...s], ['#fff000']);
});
test('свой HEX = каталожный только при однозначном совпадении', () => {
  const colors = [{ id: 'a', hex: '#FFFFFF' }, { id: 'b', hex: '#000000' }, { id: 'c', hex: '#000000' }];
  assert.equal(uniqueColorForHex(colors, 'ffffff').id, 'a');
  assert.equal(uniqueColorForHex(colors, '#000000'), null); // разные материалы не объединяем
});

// ---- HEX / RGB ----
test('HEX: нормализация регистра и #', () => { assert.equal(normalizeHex('AbC123'), '#abc123'); assert.equal(normalizeHex(' #ABC123 '), '#abc123'); });
test('HEX: невалидные значения отклоняются', () => { for (const v of ['#abc', '#gggggg', '12345', '#1234567', 'red', '', null, 'url(x)']) assert.equal(normalizeHex(v), null); });
test('RGB: диапазон 0..255, только целые', () => {
  assert.equal(rgbToHex({ r: 255, g: 0, b: 16 }), '#ff0010');
  for (const bad of [{ r: 256, g: 0, b: 0 }, { r: -1, g: 0, b: 0 }, { r: 1.5, g: 0, b: 0 }, { r: NaN, g: 0, b: 0 }, { r: Infinity, g: 0, b: 0 }]) assert.equal(rgbToHex(bad), null);
});
test('HEX↔RGB↔HSV синхронизируются без потерь', () => {
  for (const h of ['#000000', '#ffffff', '#81d8d0', '#ff0000', '#1e3a8a']) {
    assert.equal(rgbToHex(hexToRgb(h)), h);
    const hsv = rgbToHsv(hexToRgb(h));
    assert.equal(rgbToHex(hsvToRgb(hsv.h, hsv.s, hsv.v)), h);
  }
});

// ---- Копия для сервера совпадает ----
test('серверная копия правил идентична', () => {
  const a = readFileSync(new URL('../js/services/colorRules.js', import.meta.url), 'utf8');
  const b = readFileSync(new URL('../staging/order-processing/colorRules.js', import.meta.url), 'utf8');
  assert.equal(a, b);
});
