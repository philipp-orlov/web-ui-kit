// Copyright (c) 2026 Philipp Orlov

// The show: the slides one after the other over the whole screen; and their pages for the printer.

import { safeLink } from '../word/model';
import { Deck, Slide, Transition } from './model';
import { PX, SLIDE_CSS, fitAll, renderSlide } from './render';
import { adoptStyles } from './stage';

const SHOW_CSS = `
.ui-show { position: fixed; inset: 0; z-index: 10000; box-sizing: border-box; margin: 0; padding: 0; border: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; background: #000; overflow: hidden; outline: none; cursor: none; }
.ui-show.moving { cursor: default; }
.ui-show .ui-slide { position: absolute; transform-origin: 0 0; }
.ui-show a { cursor: pointer; }
.ui-show .linked { cursor: pointer; }
.ui-show p.end { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: #9aa0a6; font: 16px sans-serif; }
.ui-show-cover { position: absolute; inset: 0; z-index: 1; }
`;

const FRAMES: Record<Transition, Keyframe[]> = {
  fade: [{ opacity: 0 }, { opacity: 1 }],
  push: [{ translate: '100vw 0' }, { translate: '0 0' }],
  wipe: [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
  zoom: [{ opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1 }],
};

export interface ShowOptions {
  /** The index of the first slide; 0 without it. */
  from?: number;
  /** The show is over; the index of the slide that was on the screen. */
  ended?: (slide: number) => void;
}

/** Starts the show. The function it returns ends it. */
export function present(deck: Deck, { from = 0, ended }: ShowOptions = {}, dom: Document = document): () => void {
  adoptStyles(dom);
  const stop = new AbortController();
  const { signal } = stop;
  // a dialog keeps the page behind it from the keyboard and lies over all of it
  const root = dom.createElement('dialog');
  root.className = 'ui-show';
  root.setAttribute('aria-label', 'Slide show');
  const css = dom.createElement('style');
  css.textContent = SHOW_CSS;
  const say = dom.createElement('div');
  say.setAttribute('aria-live', 'polite');
  say.style.cssText = 'position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; white-space: nowrap';
  root.append(css, say);
  dom.body.append(root);
  root.showModal();

  // hidden slides are left out, but the show may begin with one
  const order = deck.slides.map((_, i) => i).filter(i => !deck.slides[i].hidden || i === from);
  let at = Math.max(order.indexOf(from), 0);
  let shown: HTMLElement | null = null;
  let cover: HTMLElement | null = null;
  let typed = '';
  let idle = 0;
  let over = false;

  const place = (element: HTMLElement): void => {
    const [w, h] = [deck.width * PX, deck.height * PX];
    const scale = Math.min(root.clientWidth / w, root.clientHeight / h);
    Object.assign(element.style, { left: `${(root.clientWidth - w * scale) / 2}px`, top: `${(root.clientHeight - h * scale) / 2}px`, transform: `scale(${scale})` });
  };
  const uncover = (): boolean => {
    const was = cover;
    cover?.remove();
    cover = null;
    return !!was;
  };
  const show = (index: number, move = true): void => {
    uncover();
    const old = shown;
    at = Math.min(Math.max(index, 0), order.length);
    const slide: Slide | undefined = deck.slides[order[at]];
    let element: HTMLElement;
    if (slide) {
      element = renderSlide(deck, slide, dom);
      place(element);
      for (const e of slide.elements) if (e.link) element.querySelector(`[data-id="${CSS.escape(e.id)}"]:not(.decor)`)?.classList.add('linked');
      say.textContent = `Slide ${order[at] + 1}. ` + element.innerText;
    } else {
      element = Object.assign(dom.createElement('p'), { className: 'end', textContent: 'End of the show. Click to leave.' });
      say.textContent = element.textContent;
    }
    root.append(element);
    fitAll(element);
    shown = element;
    const calm = dom.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frames = move && !calm && slide?.transition && FRAMES[slide.transition];
    // the one that pushes, pushes the old slide out
    if (old && frames && slide.transition === 'push') old.animate([{ translate: '0 0' }, { translate: '-100vw 0' }], { duration: 500, easing: 'ease', fill: 'forwards' });
    if (!frames) return void old?.remove();
    element.animate(frames, { duration: slide.transition === 'push' ? 500 : 600, easing: 'ease' }).finished.then(() => old?.remove(), () => old?.remove());
  };
  const end = (): void => {
    if (over) return;
    over = true;
    stop.abort();
    clearTimeout(idle);
    root.remove();
    if (dom.fullscreenElement) void dom.exitFullscreen().catch(() => undefined);
    ended?.(order[Math.min(at, order.length - 1)]);
  };
  const go = (by: number): void => {
    if (uncover()) return;
    if (by > 0 && at >= order.length) end();
    else show(at + by, by > 0);
  };

  root.addEventListener('cancel', e => {
    e.preventDefault();
    end();
  }, { signal });
  root.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (/^\d$/.test(key)) {
      typed += key;
      return;
    }
    const number = Number(typed);
    typed = '';
    if (key === 'enter' && number) {
      const index = order.findIndex(i => i + 1 >= number);
      show(index < 0 ? order.length - 1 : index, false);
    } else if (['arrowright', 'arrowdown', 'pagedown', ' ', 'enter', 'n'].includes(key)) go(1);
    else if (['arrowleft', 'arrowup', 'pageup', 'backspace', 'p'].includes(key)) go(-1);
    else if (key === 'home') show(0, false);
    else if (key === 'end') show(order.length - 1, false);
    else if (key === 'b' || key === 'w' || key === '.') {
      if (!uncover()) {
        cover = Object.assign(dom.createElement('div'), { className: 'ui-show-cover' });
        cover.style.background = key === 'w' ? '#fff' : '#000';
        root.append(cover);
      }
    } else if (key === 'escape') end();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }, { signal });
  root.addEventListener('click', e => {
    const target = e.target as Element;
    const id = target.closest<HTMLElement>('.linked')?.dataset['id'];
    const link = target.closest('a')?.getAttribute('href') ?? (id && deck.slides[order[at]]?.elements.find(o => o.id === id)?.link);
    if (link) {
      e.preventDefault();
      const address = safeLink(link);
      if (address) dom.defaultView?.open(address, '_blank', 'noopener');
      return;
    }
    // the left third goes back on a touch screen, where there are no keys
    go((e as PointerEvent).pointerType === 'touch' && e.clientX < root.clientWidth / 3 ? -1 : 1);
  }, { signal });
  root.addEventListener('contextmenu', e => {
    e.preventDefault();
    go(-1);
  }, { signal });
  root.addEventListener('pointermove', () => {
    root.classList.add('moving');
    clearTimeout(idle);
    idle = dom.defaultView!.setTimeout(() => root.classList.remove('moving'), 2500);
  }, { signal });
  dom.defaultView?.addEventListener('resize', () => shown?.classList.contains('ui-slide') && place(shown), { signal });
  let full = false;
  dom.addEventListener('fullscreenchange', () => {
    if (dom.fullscreenElement === root) full = true;
    else if (full) end();
  }, { signal });
  root.tabIndex = -1;
  root.focus();
  show(at);
  // without the right to the whole screen, the window is enough
  root.requestFullscreen?.().catch(() => undefined);
  return end;
}

/** Opens the browser's print dialog (which also saves a PDF) with one slide on each page. */
export function printDeck(deck: Deck, dom: Document = document): void {
  const frame = dom.createElement('iframe');
  // as wide as a slide, or the text would be measured in no room
  frame.style.cssText = `position: fixed; left: -99999px; width: ${deck.width}pt; height: ${deck.height}pt; border: 0`;
  dom.body.append(frame);
  const view = frame.contentWindow!;
  const css = view.document.createElement('style');
  css.textContent = `${SLIDE_CSS}
@page { size: ${deck.width}pt ${deck.height}pt; margin: 0; }
html, body { margin: 0; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
.ui-slide { break-after: page; break-inside: avoid; }
.ui-slide:last-child { break-after: auto; }`;
  view.document.head.append(css);
  view.document.title = deck.title ?? dom.title;
  view.document.body.append(...deck.slides.filter(s => !s.hidden).map(s => renderSlide(deck, s, view.document)));
  fitAll(view.document);
  view.addEventListener('afterprint', () => setTimeout(() => frame.remove()));
  void Promise.all([...view.document.images].map(i => i.decode().catch(() => undefined))).then(() => {
    view.focus();
    view.print();
  });
}
