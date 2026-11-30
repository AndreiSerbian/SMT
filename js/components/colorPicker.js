import { normalizeHex, hexToRgb, rgbToHex, hsvToRgb, rgbToHsv, isValidChannel } from '../services/colorRules.js';

/**
 * Компактный выбор своего цвета (Canva-подобный).
 * Desktop — popover у кнопки, mobile — нижняя панель.
 * onPreview(hex) — живое превью; onApply(hex); onCancel() — вернуть прежнее.
 * Только сплошной цвет: без прозрачности, градиентов и пипетки.
 */
export function openColorPicker({ anchor, initialHex, title, onPreview, onApply, onCancel }) {
  closeColorPicker();
  let hsv = rgbToHsv(hexToRgb(initialHex) || { r: 255, g: 255, b: 255 });
  const el = document.createElement('div');
  el.className = 'cp-popover';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', title || 'Свой цвет');
  el.innerHTML = `
    <div class="cp-title">${title || 'Свой цвет'}</div>
    <div class="cp-sv" tabindex="0" aria-label="Насыщенность и яркость"><div class="cp-sv-thumb"></div></div>
    <input class="cp-hue" type="range" min="0" max="360" step="1" aria-label="Цветовой тон">
    <div class="cp-row">
      <span class="cp-preview" aria-hidden="true"></span>
      <label class="cp-field cp-field-hex">HEX<input class="cp-hex" inputmode="text" maxlength="7" autocomplete="off" spellcheck="false"></label>
    </div>
    <div class="cp-row cp-rgb">
      <label class="cp-field">R<input class="cp-r" type="number" min="0" max="255" step="1" inputmode="numeric"></label>
      <label class="cp-field">G<input class="cp-g" type="number" min="0" max="255" step="1" inputmode="numeric"></label>
      <label class="cp-field">B<input class="cp-b" type="number" min="0" max="255" step="1" inputmode="numeric"></label>
    </div>
    <p class="cp-error" hidden>Введите цвет в формате #RRGGBB или R, G, B от 0 до 255</p>
    <div class="cp-actions">
      <button type="button" class="cp-cancel">Отмена</button>
      <button type="button" class="cp-apply">Применить</button>
    </div>`;
  const host = anchor.closest('.mpm-dialog') || document.body;
  host.appendChild(el);

  const $ = (s) => el.querySelector(s);
  const sv = $('.cp-sv'), thumb = $('.cp-sv-thumb'), hue = $('.cp-hue');
  const hexIn = $('.cp-hex'), rIn = $('.cp-r'), gIn = $('.cp-g'), bIn = $('.cp-b');
  const err = $('.cp-error'), applyBtn = $('.cp-apply');
  let current = normalizeHex(initialHex) || '#ffffff';

  const sync = (skip) => {
    const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
    current = rgbToHex(rgb);
    sv.style.background = `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${hsv.h},100%,50%))`;
    thumb.style.left = `${hsv.s * 100}%`;
    thumb.style.top = `${(1 - hsv.v) * 100}%`;
    thumb.style.background = current;
    if (skip !== 'hue') hue.value = String(Math.round(hsv.h));
    $('.cp-preview').style.background = current;
    if (skip !== 'hex') hexIn.value = current.toUpperCase();
    if (skip !== 'rgb') { rIn.value = rgb.r; gIn.value = rgb.g; bIn.value = rgb.b; }
    err.hidden = true; applyBtn.disabled = false;
    onPreview && onPreview(current);
  };
  const invalid = () => { err.hidden = false; applyBtn.disabled = true; };

  const pickSv = (e) => {
    const r = sv.getBoundingClientRect();
    hsv.s = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    hsv.v = Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height));
    sync();
  };
  sv.addEventListener('pointerdown', (e) => { sv.setPointerCapture(e.pointerId); pickSv(e); });
  sv.addEventListener('pointermove', (e) => { if (e.buttons) pickSv(e); });
  sv.addEventListener('keydown', (e) => {
    const step = 0.02;
    if (e.key === 'ArrowLeft') hsv.s = Math.max(0, hsv.s - step);
    else if (e.key === 'ArrowRight') hsv.s = Math.min(1, hsv.s + step);
    else if (e.key === 'ArrowUp') hsv.v = Math.min(1, hsv.v + step);
    else if (e.key === 'ArrowDown') hsv.v = Math.max(0, hsv.v - step);
    else return;
    e.preventDefault(); sync();
  });
  hue.addEventListener('input', () => { hsv.h = Number(hue.value); sync('hue'); });
  hexIn.addEventListener('input', () => {
    const h = normalizeHex(hexIn.value);
    if (!h) return invalid();
    hsv = rgbToHsv(hexToRgb(h)); sync('hex');
  });
  const onRgb = () => {
    const rgb = { r: Number(rIn.value), g: Number(gIn.value), b: Number(bIn.value) };
    const ok = [rIn, gIn, bIn].every(i => /^\d{1,3}$/.test(i.value.trim())) && [rgb.r, rgb.g, rgb.b].every(isValidChannel);
    if (!ok) return invalid();
    hsv = rgbToHsv(rgb); sync('rgb');
  };
  [rIn, gIn, bIn].forEach(i => i.addEventListener('input', onRgb));

  const finish = (apply) => {
    cleanup();
    if (apply) onApply && onApply(current); else onCancel && onCancel();
    anchor.focus && anchor.focus();
  };
  applyBtn.addEventListener('click', () => finish(true));
  $('.cp-cancel').addEventListener('click', () => finish(false));
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(false); } };
  const onOutside = (e) => { if (!el.contains(e.target) && e.target !== anchor) finish(false); };
  document.addEventListener('keydown', onKey, true);
  setTimeout(() => document.addEventListener('pointerdown', onOutside, true), 0);

  // позиционирование в пределах окна (desktop)
  if (window.matchMedia('(min-width: 640px)').matches) {
    const a = anchor.getBoundingClientRect(), h = host.getBoundingClientRect();
    const w = 280;
    let left = a.left - h.left; left = Math.max(8, Math.min(left, h.width - w - 8));
    let top = a.bottom - h.top + 8 + (host.scrollTop || 0);
    el.style.left = `${left}px`; el.style.top = `${top}px`;
  }

  function cleanup() {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onOutside, true);
    el.remove();
    if (_active === api) _active = null;
  }
  const api = { close: () => finish(false), element: el };
  _active = api;
  sync();
  requestAnimationFrame(() => hexIn.focus({ preventScroll: true }));
  return api;
}

let _active = null;
export function closeColorPicker() { if (_active) _active.close(); }
