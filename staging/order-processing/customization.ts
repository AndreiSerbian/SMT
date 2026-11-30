// Серверная проверка цветовой конфигурации. Клиентским source/paid/surchargePct не доверяем.
import { categoryHexes, computeSurcharge, normalizeHex, uniqueColorForHex } from './colorRules.js';

export class CustomizationError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Color = { id: string; name?: string; russian_name?: string; hex_code: string };

/**
 * Каталожный цвет: colorId обязан существовать, присланный HEX (если есть) обязан совпасть.
 * Свой цвет: без colorId, HEX строго #RRGGBB. Однозначное совпадение с каталогом → каталожный.
 */
export function resolveZone(zone: any, colors: Color[], zoneName: string) {
  if (!zone || typeof zone !== 'object') return null;
  const byId = new Map(colors.map(c => [c.id, c]));
  if (zone.colorId != null) {
    const c = typeof zone.colorId === 'string' && UUID_RE.test(zone.colorId) ? byId.get(zone.colorId) : null;
    if (!c) throw new CustomizationError('INVALID_COLOR', 'Выбранный цвет недоступен. Откройте настройку коробки и выберите цвет заново.');
    if (zone.hex != null && normalizeHex(zone.hex) !== normalizeHex(c.hex_code)) {
      throw new CustomizationError('INVALID_COLOR', 'Цвет не совпадает с каталогом. Откройте настройку коробки заново.');
    }
    return { source: 'catalog', colorId: c.id, hex: normalizeHex(c.hex_code), nameRu: c.russian_name || c.name || c.hex_code, nameEn: c.name || '' };
  }
  const hex = normalizeHex(zone.hex);
  if (!hex || zone.source !== 'custom') {
    throw new CustomizationError('INVALID_COLOR', `Некорректный цвет (${zoneName}). Откройте настройку коробки заново.`);
  }
  const match = uniqueColorForHex(colors.map(c => ({ ...c, hex: c.hex_code })), hex) as any;
  if (match) return resolveZone({ colorId: match.id }, colors, zoneName);
  const label = hex.toUpperCase();
  return { source: 'custom', colorId: null, hex, nameRu: `Свой цвет ${label}`, nameEn: `Custom ${label}` };
}

export function resolveCustomization(opts: {
  customization: any; product: any; colors: Color[]; categoryProducts: any[];
  rule: { mockupType: string; accent: 'bow' | 'handles' | null };
}) {
  const { customization, product, colors, categoryProducts, rule } = opts;
  const main = resolveZone(customization.main, colors, 'main');
  const side = resolveZone(customization.side, colors, 'side');
  if (!main || !side) throw new CustomizationError('INVALID_CUSTOMIZATION', 'Конфигурация коробки неполная. Откройте настройку коробки заново.');
  let accent: any = null;
  if (customization.accent) {
    if (!rule.accent || customization.accent.type !== rule.accent) {
      throw new CustomizationError('INVALID_CUSTOMIZATION', 'Конфигурация коробки не подходит к товару. Откройте настройку заново.');
    }
    accent = resolveZone(customization.accent, colors, 'accent');
  }
  const cat = categoryHexes(categoryProducts, product.category_id);
  const baseHex = normalizeHex(product.color_hex);
  if (baseHex) cat.add(baseHex);
  const { mainPaid, sidePaid, surchargePct } = computeSurcharge({ main, side }, baseHex, cat);
  const tag = (z: any) => ({ ...z, source: z.source === 'custom' ? 'custom' : (cat.has(z.hex) ? 'category' : 'catalog') });
  const baselineColor = baseHex ? uniqueColorForHex(colors.map(c => ({ ...c, hex: c.hex_code })), baseHex) as any : null;
  return {
    surchargePct,
    customization: {
      schemaVersion: 2,
      mockupType: rule.mockupType,
      productArtikul: product.artikul || product.id,
      main: { ...tag(main), changed: main.hex !== baseHex, paid: mainPaid },
      side: { ...tag(side), changed: sidePaid, paid: sidePaid },
      accent: accent ? { type: rule.accent, ...tag(accent), changed: null, paid: false } : null,
      baseline: { colorId: baselineColor?.id || null, hex: product.color_hex || null, source: 'products.color_hex' },
      paidBoxCustomization: surchargePct > 0,
      surchargePct,
      validatedBy: 'server',
    },
  };
}
