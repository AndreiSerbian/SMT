/**
 * colorRules — чистые правила цветов и доплаты. Без зависимостей.
 * ТОТ ЖЕ файл копируется в supabase/functions/order-processing/colorRules.js
 * (тест scripts/color-rules.test.mjs следит, чтобы копии совпадали).
 *
 * Правила (утверждены владельцем):
 *  - корпус (main): цвет из стандартной палитры категории — без доплаты;
 *    цвет другой категории или свой HEX — +10%;
 *  - боковушка (side): отличается от цвета товара — +10%;
 *  - бант/ручки (accent): всегда без доплаты;
 *  - доплата не суммируется: 0% или 10%.
 */
export const SURCHARGE_PCT = 10;
const HEX_RE = /^#?([0-9a-f]{6})$/i;

/** '#AbC123' | 'abc123' → '#abc123'; иначе null. */
export function normalizeHex(value) {
  if (typeof value !== 'string') return null;
  const m = value.trim().match(HEX_RE);
  return m ? `#${m[1].toLowerCase()}` : null;
}

export function isValidChannel(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 255;
}

export function hexToRgb(hex) {
  const h = normalizeHex(hex);
  if (!h) return null;
  return { r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) };
}

export function rgbToHex(rgb) {
  if (!rgb || ![rgb.r, rgb.g, rgb.b].every(isValidChannel)) return null;
  return '#' + [rgb.r, rgb.g, rgb.b].map(v => v.toString(16).padStart(2, '0')).join('');
}

/** h 0..360, s,v 0..1 → rgb ints. */
export function hsvToRgb(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return { r: Math.round(f(5) * 255), g: Math.round(f(3) * 255), b: Math.round(f(1) * 255) };
}

export function rgbToHsv({ r, g, b }) {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  let h = 0;
  if (d) {
    if (max === R) h = 60 * (((G - B) / d) % 6);
    else if (max === G) h = 60 * ((B - R) / d + 2);
    else h = 60 * ((R - G) / d + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max ? d / max : 0, v: max };
}

/**
 * Палитра категории: HEX цветов активных товаров этой категории.
 * @param {Array<{category_id:any,color_hex:string,is_active?:boolean}>} products
 */
export function categoryHexes(products, categoryId) {
  const set = new Set();
  for (const p of products || []) {
    if (p && p.category_id === categoryId && p.is_active !== false) {
      const h = normalizeHex(p.color_hex);
      if (h) set.add(h);
    }
  }
  return set;
}

/**
 * Каталожный цвет, однозначно соответствующий HEX (ровно одна запись).
 * Несколько записей с одним HEX = разные материалы → не объединяем.
 */
export function uniqueColorForHex(colors, hex) {
  const h = normalizeHex(hex);
  if (!h) return null;
  const hits = (colors || []).filter(c => normalizeHex(c.hex) === h);
  return hits.length === 1 ? hits[0] : null;
}

/** Корпус в стандартной палитре категории? */
export function isStandardMain(hex, catHexes) {
  const h = normalizeHex(hex);
  return Boolean(h && catHexes && catHexes.has(h));
}

/**
 * Итоговая доплата. zones: { main?:{hex,source}, side?:{hex}, accent?:{hex} }.
 * Свой HEX (source 'custom') для корпуса всегда платный: однозначные совпадения
 * с каталогом заранее превращаются в каталожный цвет (resolveZone).
 * baselineHex — цвет товара (products.color_hex).
 */
export function computeSurcharge({ main, side }, baselineHex, catHexes) {
  const base = normalizeHex(baselineHex);
  const mainPaid = Boolean(main) && (main.source === 'custom' || !isStandardMain(main.hex, catHexes));
  const sideChanged = Boolean(side) && normalizeHex(side.hex) !== base;
  return {
    mainPaid,
    sidePaid: sideChanged,
    surchargePct: (mainPaid || sideChanged) ? SURCHARGE_PCT : 0,
  };
}
