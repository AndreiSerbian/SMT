import { assertEquals, assertThrows } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { resolveCustomization } from './customization.ts';

const U = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const colors = [
  { id: U(1), name: 'Tiffany', russian_name: 'Тиффани', hex_code: '#81D8D0' },
  { id: U(2), name: 'White', russian_name: 'Белый', hex_code: '#FFFFFF' },
  { id: U(3), name: 'Red', russian_name: 'Красный', hex_code: '#FF0000' },
  { id: U(4), name: 'Black matte', russian_name: 'Чёрный мат', hex_code: '#000000' },
  { id: U(5), name: 'Black gloss', russian_name: 'Чёрный глянец', hex_code: '#000000' },
];
const product = { id: 'p', artikul: '0591', category_id: 7, color_hex: '#81D8D0' };
const categoryProducts = [product, { category_id: 7, color_hex: '#FFFFFF' }, { category_id: 8, color_hex: '#FF0000' }];
const rule = { mockupType: 'ribbon_box', accent: 'bow' as const };
const run = (c: any) => resolveCustomization({ customization: c, product, colors, categoryProducts, rule });
const cat = (id: number) => ({ colorId: U(id) });
const custom = (hex: string) => ({ source: 'custom', hex });

Deno.test('корпус стандартный цвет категории — 0%', () => assertEquals(run({ main: cat(2), side: cat(1) }).surchargePct, 0));
Deno.test('корпус цвет другой категории — 10%', () => assertEquals(run({ main: cat(3), side: cat(1) }).surchargePct, 10));
Deno.test('корпус свой HEX — 10%', () => assertEquals(run({ main: custom('#123456'), side: cat(1) }).surchargePct, 10));
Deno.test('свой HEX = стандартный цвет категории → бесплатно', () => {
  const r = run({ main: custom('ffffff'), side: cat(1) });
  assertEquals(r.surchargePct, 0); assertEquals(r.customization.main.colorId, U(2));
});
Deno.test('неоднозначный HEX (разные материалы) остаётся своим', () =>
  assertEquals(run({ main: custom('#000000'), side: cat(1) }).customization.main.source, 'custom'));
Deno.test('боковушка изменена — 10%; возвращена — 0%', () => {
  assertEquals(run({ main: cat(1), side: cat(2) }).surchargePct, 10);
  assertEquals(run({ main: cat(2), side: custom('#81d8d0') }).surchargePct, 0);
});
Deno.test('бант свой цвет — 0%', () => assertEquals(run({ main: cat(1), side: cat(1), accent: { type: 'bow', ...custom('#abcdef') } }).surchargePct, 0));
Deno.test('клиентские paid/surchargePct игнорируются', () =>
  assertEquals(run({ main: { ...cat(3), paid: false }, side: cat(1), surchargePct: 0 }).surchargePct, 10));
Deno.test('colorId с чужим HEX отклоняется', () => { assertThrows(() => run({ main: { colorId: U(2), hex: '#000001' }, side: cat(1) })); });
Deno.test('невалидный HEX и инъекции отклоняются', () => {
  for (const hex of ['#fff', 'red', 'url(javascript:1)', '#12345g', '']) assertThrows(() => run({ main: custom(hex), side: cat(1) }));
  assertThrows(() => run({ main: { hex: '#123456' }, side: cat(1) })); // без source:custom
});
Deno.test('старый формат v1 (colorId + hex) принимается', () => {
  const r = run({ schemaVersion: 1, main: { colorId: U(2), hex: '#FFFFFF', changed: true }, side: { colorId: U(1), hex: '#81D8D0', changed: false } });
  assertEquals(r.surchargePct, 0);
});
