import { mockupService } from '../services/mockupService.js';
import { resolveImageUrl } from '../services/mediaResolver.js';
import { createPhotoRenderer } from '../services/mockupPhotoRenderer.js';
import { createBagRenderer } from '../services/bagPhotoRenderer.js';
import { createMagnetRenderer } from '../services/magnetPhotoRenderer.js';
import { cartService } from '../services/cartService.js';
import { surchargePctFor, unitPriceWithSurcharge } from '../services/pricingService.js';
import { productsService } from '../services/productsService.js';
import { categoryHexes, computeSurcharge, normalizeHex, uniqueColorForHex } from '../services/colorRules.js';
import { openColorPicker, closeColorPicker } from './colorPicker.js';


/**
 * mockupPreviewModal — POC двухцветной кастомизации.
 * Только предпросмотр. Никаких записей в Supabase / корзину / заказ.
 *
 * Перекраска выполняется локально изменением CSS custom properties на корневом SVG,
 * без повторной загрузки ассета.
 */

const MockupPreviewModal = {
  _overlay: null,
  _lastFocused: null,
  _onClose: null,

  async open(product, triggerEl) {
    this._lastFocused = triggerEl || document.activeElement;

    let model;
    try {
      model = await mockupService.getModelForProduct(product);
    } catch (e) {
      console.error('[mockupPreview] getModelForProduct failed', e);
      this._renderFallback(product);
      return;
    }
    const photoView = mockupService.getPhotoView(model, 'photo_closed_45');
    if (photoView) {
      await this._openPhoto(product, model, photoView);
      return;
    }

    if (!model || !mockupService.isPreviewAvailable(model, 'closed_45')) {
      return; // кнопка не должна была показываться
    }


    const palette = await mockupService.getPalette().catch(() => []);
    const baseColorHex = product.color_hex || '#E5E5E5';
    const baseColorId = String(baseColorHex).toLowerCase();

    // второй цвет по умолчанию — первый отличный от базового
    const defaultSecond = palette.find(c => c.id !== baseColorId) || palette[0] || null;

    const config = {
      type: 'two_color',
      product_id: product.artikul || product.id,
      mockup_model: model.id,
      variant: model.variant || 'default',
      view: 'closed_45',
      outer_color_id: baseColorId,
      inner_side_color_id: defaultSecond ? defaultSecond.id : null,
      ribbon_color_id: null,
      estimated_price_modifier_percent: model.price_modifier_percent || 10
    };

    const basePrice = Number(product.price_rub || product.price || 0);
    const estimated = mockupService.estimatePrice(basePrice, model);

    // Палитру кэшируем ДО _applyColors, иначе начальный второй цвет считается неизвестным
    this._paletteCache = palette;

    this._buildShell(product, model, config, palette, baseColorHex, estimated);
    await this._loadSvg(model, product);
    this._applyColors(config, baseColorHex);
    this._renderPalette(palette, config, baseColorHex, estimated, model);
    this._attachListeners();
  },

  /**
   * Фото-мокап с бантом: 3 независимые зоны (корпус / боковушка / бант).
   * Ограничений на совпадение цветов нет.
   */
  async _openPhoto(product, model, view) {
    const palette = await mockupService.getPalette().catch(() => []);
    this._paletteCache = palette;
    // Стандартная палитра категории = цвета активных товаров той же категории (category_id).
    const allProducts = await productsService.getActiveProducts().catch(() => []);
    const catHexes = categoryHexes(allProducts, product.category_id);
    if (product.color_hex && normalizeHex(product.color_hex)) catHexes.add(normalizeHex(product.color_hex));
    const categoryPalette = palette.filter(c => catHexes.has(normalizeHex(c.hex)));
    const extendedPalette = palette.filter(c => !catHexes.has(normalizeHex(c.hex)));

    const baseHex = product.color_hex || (palette[0] && palette[0].hex) || '#FFFFFF';
    const baseId = String(baseHex).toLowerCase();
    const pick = (id) => palette.find(c => c.id === id) || {
      id: baseId, key: baseId, colorId: null,
      name: product.color || 'Текущий цвет',
      nameRu: product.color || 'Текущий цвет',
      nameEn: product.color || '',
      hex: baseHex
    };

    const { zones, baseline, mockupType } = mockupService.getBaselineConfig(product, model, view);
    // Стартовое состояние = заводская конфигурация товара: ничего ещё не изменено.
    const state = {};
    zones.forEach(z => { state[z] = pick(baseline[z] || baseId); });

    const isBag = view.type === 'photo_bag_maps';
    const isMagnet = view.type === 'photo_magnet_maps';
    const title = isBag ? 'Коробка-сумка — предпросмотр'
      : isMagnet ? 'Двухцветная коробка — предпросмотр'
      : 'Коробка с лентой — предпросмотр';

    const basePrice = Number(product.price_rub || product.price || 0);

    this._closeExisting();
    const overlay = document.createElement('div');
    overlay.id = 'mockup-preview-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'mockup-preview-title');
    overlay.className = 'mpm-overlay';
    overlay.innerHTML = `
      <div class="mpm-backdrop" data-mpm-close></div>
      <div class="mpm-dialog" tabindex="-1">
        <button class="mpm-close" type="button" aria-label="Закрыть предпросмотр" data-mpm-close>×</button>
        <h2 id="mockup-preview-title" class="mpm-title">${title}</h2>
        <div class="mpm-body">
          <div class="mpm-preview-col">
            <div class="mpm-preview-wrap">
              <div class="mpm-preview">
                <canvas id="mpm-canvas" class="mpm-canvas" role="img"
                  aria-label="${this._esc(title)}"></canvas>
              </div>
            </div>
            <p class="mpm-caption" id="mpm-caption"></p>
          </div>
          <div class="mpm-controls-col">
            ${zones.map(zone => `
              <div class="mpm-control-group">
                <div class="mpm-control-label">${this._zoneLabel(zone)}</div>
                <div class="mpm-palette" id="mpm-palette-${zone}" role="radiogroup"
                  aria-label="${this._zoneLabel(zone)}"></div>
                <div class="mpm-base-name" id="mpm-name-${zone}"></div>
              </div>
            `).join('')}
            <div class="mpm-price-block">
              <p class="mpm-price" id="mpm-price"></p>
              <p class="mpm-surcharge" id="mpm-surcharge"></p>
            </div>
            <div class="mpm-qty-row">
              <label class="mpm-control-label" for="mpm-qty">Количество</label>
              <input id="mpm-qty" class="mpm-qty-input" type="number" min="1" value="1">
            </div>
            <button type="button" class="mpm-add-to-cart" id="mpm-add-to-cart">Добавить в корзину</button>
            <p class="mpm-disclaimer">Фактический оттенок материала может отличаться от изображения на экране.</p>
            <p class="mpm-disclaimer">Это предварительный предпросмотр. Реальный результат зависит от материалов и подтверждается менеджером при оформлении.</p>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    this._overlay = overlay;
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => overlay.querySelector('.mpm-dialog').focus());
    this._attachListeners();

    const canvas = overlay.querySelector('#mpm-canvas');
    const renderer = isBag ? createBagRenderer(view)
      : isMagnet ? createMagnetRenderer(view)
      : createPhotoRenderer(view);

    const buildCustomization = () => this._buildCustomization({
      product, mockupType, zones, baseline, state, baseId, catHexes
    });

    const updatePrice = () => {
      const customization = buildCustomization();
      const unit = unitPriceWithSurcharge(basePrice, customization.surchargePct);
      const priceEl = overlay.querySelector('#mpm-price');
      const surchargeEl = overlay.querySelector('#mpm-surcharge');
      if (priceEl) {
        priceEl.textContent = `Цена за шт.: ₽${unit} · Финальная стоимость подтверждается менеджером`;
      }
      if (surchargeEl) {
        surchargeEl.textContent = customization.surchargePct > 0
          ? `Кастомизация коробки: +${customization.surchargePct}%`
          : 'Доплата за кастомизацию: нет';
      }
      return customization;
    };

    const paint = () => {
      const colors = {};
      zones.forEach(z => { colors[z] = state[z].hex; });
      renderer.render(canvas, colors);
      overlay.querySelector('#mpm-caption').textContent =
        'Вид: закрытая 45° · ' + zones.map(z => `${this._zoneLabel(z)}: ${state[z].name}`).join(' · ');
      zones.forEach(z => {
        const el = overlay.querySelector(`#mpm-name-${z}`);
        if (el) el.textContent = state[z].name;
      });
      this._updatePhotoContrast(state);
      updatePrice();
    };

    const customColor = (hex) => {
      const h = normalizeHex(hex);
      // Однозначное совпадение с каталогом = тот же стандартный цвет, а не «свой».
      const match = uniqueColorForHex(palette, h);
      if (match) return match;
      const label = h.toUpperCase();
      return { id: `custom:${h}`, key: h, colorId: null, hex: h, name: label,
        nameRu: `Свой цвет ${label}`, nameEn: `Custom ${label}`, source: 'custom' };
    };
    const swatch = (c, zone) => {
      const sel = c.id === state[zone].id;
      return `<button type="button" role="radio" aria-checked="${sel}"
        aria-label="${this._esc(c.name)}" title="${this._esc(c.name)}"
        class="mpm-swatch-btn ${sel ? 'mpm-swatch-selected' : ''}"
        style="background-color:${this._esc(normalizeHex(c.hex) || '#ffffff')}"
        data-color-id="${this._esc(c.id)}"></button>`;
    };
    const renderZone = (zone) => {
      const container = overlay.querySelector(`#mpm-palette-${zone}`);
      const custom = state[zone].source === 'custom' ? state[zone] : null;
      const extSelected = extendedPalette.some(c => c.id === state[zone].id);
      const wasOpen = container.querySelector('details')?.open;
      container.innerHTML = `
        <div class="mpm-swatch-row">
          ${categoryPalette.map(c => swatch(c, zone)).join('')}
          ${custom ? swatch(custom, zone) : ''}
          <button type="button" class="mpm-add-color" data-add-color
            aria-label="Свой цвет: ${this._zoneLabel(zone)}" title="Свой цвет (HEX / RGB)">+</button>
        </div>
        ${extendedPalette.length ? `
        <details class="mpm-more" ${wasOpen || extSelected ? 'open' : ''}>
          <summary>Другие цвета каталога</summary>
          <div class="mpm-swatch-row">${extendedPalette.map(c => swatch(c, zone)).join('')}</div>
        </details>` : ''}`;
    };
    zones.forEach(zone => {
      const container = overlay.querySelector(`#mpm-palette-${zone}`);
      renderZone(zone);
      container.addEventListener('click', (e) => {
        const add = e.target.closest('[data-add-color]');
        if (add) {
          const previous = state[zone];
          openColorPicker({
            anchor: add,
            title: `Свой цвет — ${this._zoneLabel(zone).toLowerCase()}`,
            initialHex: previous.hex,
            onPreview: (hex) => { state[zone] = customColor(hex); paint(); },
            onApply: (hex) => { state[zone] = customColor(hex); renderZone(zone); paint(); },
            onCancel: () => { state[zone] = previous; renderZone(zone); paint(); },
          });
          return;
        }
        const btn = e.target.closest('.mpm-swatch-btn');
        if (!btn) return;
        const id = btn.getAttribute('data-color-id');
        const color = palette.find(c => c.id === id) || (state[zone].id === id ? state[zone] : null);
        if (!color) return;
        state[zone] = color;
        renderZone(zone);
        paint();
      });
    });

    const addBtn = overlay.querySelector('#mpm-add-to-cart');
    if (addBtn) {
      addBtn.addEventListener('click', async () => {
        const qtyInput = overlay.querySelector('#mpm-qty');
        const qty = Math.max(1, parseInt(qtyInput && qtyInput.value, 10) || 1);
        const customization = buildCustomization();
        addBtn.disabled = true;
        try {
          await cartService.addLine({
            id: product.id || product.artikul,
            quantity: qty,
            customization,
          });
          addBtn.textContent = 'Добавлено в корзину ✓';
          setTimeout(() => this.close(), 900);
        } catch (err) {
          console.error('[mockupPreview] add to cart failed', err);
          addBtn.disabled = false;
          addBtn.textContent = 'Не удалось добавить — повторите';
        }
      });
    }

    updatePrice();

    try {
      await renderer.load();
      paint();
    } catch (e) {
      console.error('[mockupPreview] photo assets load failed', e);
      const wrap = overlay.querySelector('.mpm-preview');
      if (wrap) {
        wrap.innerHTML = `<p class="mpm-fallback-msg">Не удалось загрузить предпросмотр. Попробуйте открыть его ещё раз.</p>`;
      }
    }
  },

  /**
   * Бизнес-конфигурация для корзины/заказа.
   * `changed` = отличие от заводской конфигурации товара, а не факт клика.
   * Растровые данные не сохраняются.
   */
  _buildCustomization({ product, mockupType, zones, baseline, state, baseId, catHexes }) {
    const snap = (zone) => {
      const c = state[zone];
      if (!c) return null;
      const base = baseline[zone] || baseId;
      return {
        source: c.source === 'custom' ? 'custom'
          : (catHexes && catHexes.has(normalizeHex(c.hex)) ? 'category' : 'catalog'),
        colorId: c.colorId || null,
        hex: normalizeHex(c.hex) || c.hex,
        nameRu: c.nameRu || c.name || '',
        nameEn: c.nameEn || '',
        changed: String(c.hex || '').toLowerCase() !== String(base || '').toLowerCase(),
      };
    };

    const accentZone = zones.find(z => z === 'bow' || z === 'handles') || null;
    const main = zones.includes('main') ? snap('main') : null;
    const side = zones.includes('side') ? snap('side') : null;
    const accent = accentZone
      ? { type: accentZone, ...snap(accentZone) }
      : null;

    const { mainPaid, sidePaid } = computeSurcharge({ main, side }, baseId, catHexes || new Set());
    if (main) main.paid = mainPaid;
    if (side) side.paid = sidePaid;
    const customization = {
      schemaVersion: 2,
      mockupType: mockupType || null,
      productArtikul: product.artikul || product.id || null,
      main,
      side,
      accent,
      paidBoxCustomization: mainPaid || sidePaid,
      surchargePct: 0,
    };
    customization.surchargePct = surchargePctFor(customization);
    return customization;
  },


  _zoneLabel(zone) {
    return zone === 'main' ? 'Основной цвет корпуса'
      : zone === 'side' ? 'Цвет боковушки'
      : zone === 'handles' ? 'Цвет ручек'
      : 'Цвет ленты';
  },

  /**
   * Общая логика контрастного фона: включается только при белом MAIN.
   * Работает для коробки с бантом, коробки-сумки и магнитной коробки.
   * Не затрагивает side/bow/handles — только основной цвет корпуса.
   */
  _isWhiteMain(color) {
    if (!color) return false;
    const name = String(color.name || '').toLowerCase();
    const hex = String(color.hex || '').toLowerCase();
    return name.startsWith('бел') || hex === '#ffffff' || hex === '#f8f8ff';
  },

  _setContrastForColor(color) {
    const wrap = this._overlay && this._overlay.querySelector('.mpm-preview-wrap');
    if (!wrap) return;
    wrap.classList.toggle('mpm-preview-wrap--contrast', this._isWhiteMain(color));
  },

  _updatePhotoContrast(state) {
    this._setContrastForColor(state && state.main);
  },

  _updateSvgContrast(config, palette) {
    const paletteCache = palette || this._paletteCache || [];
    const main = paletteCache.find(c => c.id === config.outer_color_id);
    this._setContrastForColor(main);
  },



  _buildShell(product, model, config, palette, baseColorHex, estimated) {
    this._closeExisting();
    const overlay = document.createElement('div');
    overlay.id = 'mockup-preview-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'mockup-preview-title');
    overlay.className = 'mpm-overlay';
    overlay.innerHTML = `
      <div class="mpm-backdrop" data-mpm-close></div>
      <div class="mpm-dialog" tabindex="-1">
        <button class="mpm-close" type="button" aria-label="Закрыть предпросмотр" data-mpm-close>×</button>
        <h2 id="mockup-preview-title" class="mpm-title">Двухцветная коробка — предпросмотр</h2>
        <div class="mpm-body">
          <div class="mpm-preview-col">
            <div class="mpm-preview-wrap" id="mpm-preview-wrap">
              <div class="mpm-preview-fallback" id="mpm-fallback" hidden>
                <img class="mpm-fallback-img" alt="${this._esc(product.name)}" />
                <p class="mpm-fallback-msg">Не удалось загрузить предпросмотр. Попробуйте открыть его ещё раз.</p>
              </div>
              <div class="mpm-preview" id="mpm-preview"></div>
            </div>
            <p class="mpm-caption" id="mpm-caption"></p>
          </div>
          <div class="mpm-controls-col">
            <div class="mpm-control-group">
              <div class="mpm-control-label">Внешний цвет (базовый)</div>
              <div class="mpm-base-color">
                <span class="mpm-swatch mpm-swatch-base" id="mpm-base-swatch"></span>
                <span id="mpm-base-name" class="mpm-base-name"></span>
              </div>
            </div>
            <div class="mpm-control-group">
              <div class="mpm-control-label">Второй цвет (боковушка)</div>
              <div class="mpm-palette" id="mpm-palette" role="radiogroup" aria-label="Второй цвет"></div>
              <p class="mpm-hint" id="mpm-hint" hidden></p>
            </div>
            <div class="mpm-price-block">
              <p class="mpm-price" id="mpm-price">Предварительная цена: ₽${estimated} · Финальная стоимость подтверждается менеджером</p>
            </div>
            <p class="mpm-disclaimer">Это предварительный предпросмотр. Реальный результат зависит от материалов и подтверждается менеджером при оформлении.</p>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    this._overlay = overlay;
    document.body.style.overflow = 'hidden';

    // базовый цвет
    overlay.querySelector('#mpm-base-swatch').style.backgroundColor = baseColorHex;
    overlay.querySelector('#mpm-base-name').textContent = product.color || 'Текущий цвет';
    this._updateSvgContrast(config, palette);

    const dialog = overlay.querySelector('.mpm-dialog');
    requestAnimationFrame(() => dialog.focus());
  },

  async _loadSvg(model, product) {
    const previewEl = this._overlay.querySelector('#mpm-preview');
    const fallbackEl = this._overlay.querySelector('#mpm-fallback');
    const fallbackImg = this._overlay.querySelector('.mpm-fallback-img');
    try {
      const res = await fetch(model.views['closed_45'].asset, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`SVG HTTP ${res.status}`);
      const text = await res.text();
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      const svg = doc.querySelector('svg');
      if (!svg) throw new Error('SVG root not found');
      // безопасность: удаляем скрипты/foreignObject/external href
      svg.querySelectorAll('script, foreignObject').forEach(n => n.remove());
      svg.querySelectorAll('[href^="http"], [xlink\\:href^="http"]').forEach(n => n.removeAttribute('href'));
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      svg.style.maxWidth = '100%';
      svg.style.height = 'auto';
      previewEl.replaceChildren(svg);
    } catch (e) {
      console.error('[mockupPreview] SVG load failed', e);
      previewEl.replaceChildren();
      fallbackEl.hidden = false;
      try {
        fallbackImg.src = resolveImageUrl(product.photos && product.photos[0]) || '';
      } catch (_) { /* ignore */ }
    }
  },

  _applyColors(config, baseColorHex) {
    const previewEl = this._overlay.querySelector('#mpm-preview');
    const svg = previewEl.querySelector('svg');
    if (!svg) return;
    const palette = this._paletteCache || [];
    const second = palette.find(c => c.id === config.inner_side_color_id);
    const secondHex = second ? second.hex : baseColorHex;
    svg.style.setProperty('--zone-outer-top', baseColorHex);
    svg.style.setProperty('--zone-outer-front', baseColorHex);
    svg.style.setProperty('--zone-side', secondHex);
    this._updateCaption(config, second);
    this._updateSvgContrast(config);
  },

  _updateCaption(config, second) {
    const caption = this._overlay.querySelector('#mpm-caption');
    if (!caption) return;
    const name = second ? second.name : '—';
    caption.textContent = `Вид: закрытая 45° · Второй цвет: ${name}`;
  },

  _renderPalette(palette, config, baseColorHex, estimated, model) {
    this._paletteCache = palette;
    const container = this._overlay.querySelector('#mpm-palette');
    container.innerHTML = palette.map(c => {
      const isBase = c.id === config.outer_color_id;
      const selected = c.id === config.inner_side_color_id;
      const disabled = isBase && model.two_color && model.two_color.disallow_same_color;
      return `
        <button type="button"
          role="radio"
          aria-checked="${selected}"
          aria-label="${this._esc(c.name)}"
          ${disabled ? 'disabled' : ''}
          class="mpm-swatch-btn ${selected ? 'mpm-swatch-selected' : ''} ${disabled ? 'mpm-swatch-disabled' : ''}"
          style="background-color:${c.hex}"
          title="${this._esc(c.name)}${disabled ? ' (совпадает с внешним)' : ''}"
          data-color-id="${this._esc(c.id)}">
          ${selected ? '<span class="mpm-check">✓</span>' : ''}
        </button>
      `;
    }).join('');

    container.querySelectorAll('.mpm-swatch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-color-id');
        this._selectColor(id, config, baseColorHex, estimated, model);
      });
    });

    // первичная валидация
    this._validate(config, model, baseColorHex);
  },

  _selectColor(id, config, baseColorHex, estimated, model) {
    config.inner_side_color_id = id;
    const palette = this._paletteCache || [];
    const second = palette.find(c => c.id === id);
    // обновить визуал свотчей
    const container = this._overlay.querySelector('#mpm-palette');
    container.querySelectorAll('.mpm-swatch-btn').forEach(btn => {
      const bid = btn.getAttribute('data-color-id');
      const isSel = bid === id;
      btn.setAttribute('aria-checked', String(isSel));
      btn.classList.toggle('mpm-swatch-selected', isSel);
      btn.innerHTML = isSel ? '<span class="mpm-check">✓</span>' : '';
    });
    this._applyColors(config, baseColorHex);
    this._validate(config, model, baseColorHex);
  },

  _validate(config, model, baseColorHex) {
    const hint = this._overlay.querySelector('#mpm-hint');
    const result = mockupService.validateTwoColor(config, model);
    if (!result.ok) {
      hint.hidden = false;
      hint.textContent = result.reason;
    } else {
      hint.hidden = true;
      hint.textContent = '';
    }
  },

  _attachListeners() {
    const overlay = this._overlay;
    overlay.querySelectorAll('[data-mpm-close]').forEach(el =>
      el.addEventListener('click', () => this.close())
    );
    this._keyHandler = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      else if (e.key === 'Tab') { this._trapFocus(e); }
    };
    document.addEventListener('keydown', this._keyHandler);
  },

  _trapFocus(e) {
    const overlay = this._overlay;
    if (!overlay) return;
    const focusables = overlay.querySelectorAll('button:not([disabled]), [tabindex]:not([tabindex="-1"])');
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  },

  _renderFallback(product) {
    this._buildShell(product, { id: 'unknown', variant: 'default', views: {}, price_modifier_percent: 10 },
      {}, [], '#E5E5E5', 0);
    const previewEl = this._overlay.querySelector('#mpm-preview');
    previewEl.innerHTML = `<p style="padding:24px;text-align:center;color:#6b7280">Предпросмотр недоступен для этого товара.</p>`;
  },

  _closeExisting() {
    if (this._overlay) this.close();
  },

  close() {
    closeColorPicker();
    if (this._keyHandler) { document.removeEventListener('keydown', this._keyHandler); this._keyHandler = null; }
    if (this._overlay) { this._overlay.remove(); this._overlay = null; }
    document.body.style.overflow = '';
    if (this._lastFocused && typeof this._lastFocused.focus === 'function') {
      this._lastFocused.focus();
    }
  },

  _esc(s) {
    const map = { '&': '\u0026amp;', '<': '\u0026lt;', '>': '\u0026gt;', '"': '\u0026quot;', "'": '\u0026#39;' };
    return String(s == null ? '' : s).replace(/[&<>"']/g, ch => map[ch]);
  }
};

window.MockupPreviewModal = MockupPreviewModal;
export { MockupPreviewModal };
export default MockupPreviewModal;
