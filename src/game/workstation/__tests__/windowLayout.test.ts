import { describe, expect, it } from 'vitest';
import {
  LAYOUT_KEY,
  PRESETS,
  WIN_IDS,
  WIN_INFO,
  clampRect,
  close,
  defaultLayout,
  displayRect,
  focused,
  freeArea,
  layoutFreeArea,
  loadLayout,
  minimize,
  parseLayout,
  presetLayout,
  raise,
  resizeRect,
  serializeLayout,
  setRect,
  show,
  snapRect,
  snapZone,
  storeLayout,
  taskbarClick,
  toggleMax,
  visible,
  zoneRect,
  type Layout,
  type Rect,
  type Size,
} from '../windows/layout';

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const inside = (r: Rect, area: Size) => r.x >= 0 && r.y >= 0 && r.x + r.w <= area.w && r.y + r.h <= area.h;

/** Work areas from 1280x720 to 4K (minus the top bar and the taskbar). */
const AREAS: Size[] = [
  { w: 1280, h: 626 },
  { w: 1366, h: 674 },
  { w: 1600, h: 806 },
  { w: 1920, h: 986 },
  { w: 3840, h: 2066 },
];

describe('clamping', () => {
  const area = { w: 1000, h: 600 };
  it('keeps a window inside the work area', () => {
    expect(clampRect({ x: -50, y: -20, w: 300, h: 200 }, area)).toEqual({ x: 0, y: 0, w: 300, h: 200 });
    expect(clampRect({ x: 900, y: 550, w: 300, h: 200 }, area)).toEqual({ x: 700, y: 400, w: 300, h: 200 });
  });
  it('keeps the minimum size, but never more than the area', () => {
    expect(clampRect({ x: 10, y: 10, w: 20, h: 20 }, area, { w: 200, h: 100 })).toEqual({ x: 10, y: 10, w: 200, h: 100 });
    expect(clampRect({ x: 10, y: 10, w: 5000, h: 5000 }, area, { w: 200, h: 100 })).toEqual({ x: 0, y: 0, w: 1000, h: 600 });
    expect(clampRect({ x: 0, y: 0, w: 10, h: 10 }, { w: 150, h: 80 }, { w: 200, h: 100 })).toEqual({ x: 0, y: 0, w: 150, h: 80 });
  });
  it('a window follows the browser window: fractions of the area, clamped when shown', () => {
    const l = setRect(defaultLayout(area), 'watch', { x: 500, y: 300, w: 400, h: 200 }, area);
    expect(displayRect('watch', l.wins.watch, { w: 2000, h: 1200 })).toEqual({ x: 1000, y: 600, w: 800, h: 400 });
    // a tiny window keeps its minimum size and stays inside
    const small = { w: 300, h: 150 };
    const r = displayRect('watch', l.wins.watch, small);
    expect(r.w).toBe(WIN_INFO.watch.minW);
    expect(r.h).toBe(WIN_INFO.watch.minH);
    expect(inside(r, small)).toBe(true);
  });
  it('a maximized window fills the work area', () => {
    const l = toggleMax(defaultLayout(area), 'logic');
    expect(displayRect('logic', l.wins.logic, area)).toEqual({ x: 0, y: 0, w: 1000, h: 600 });
  });
});

describe('snapping', () => {
  const area = { w: 1000, h: 600 };
  it('snaps a moved window to the screen edges', () => {
    expect(snapRect({ x: 7, y: 594 - 200, w: 300, h: 200 }, area, [], 'move')).toEqual({ x: 0, y: 400, w: 300, h: 200 });
    expect(snapRect({ x: 40, y: 40, w: 300, h: 200 }, area, [], 'move')).toEqual({ x: 40, y: 40, w: 300, h: 200 });
  });
  it('snaps to the edges of other windows next to it', () => {
    const other = { x: 100, y: 100, w: 300, h: 300 };
    // left edge onto the other's right edge
    expect(snapRect({ x: 406, y: 150, w: 200, h: 100 }, area, [other], 'move').x).toBe(400);
    // a window far below does not pull
    expect(snapRect({ x: 406, y: 500, w: 200, h: 50 }, area, [{ x: 100, y: 0, w: 300, h: 100 }], 'move').x).toBe(406);
  });
  it('a resize snaps only the moving edge', () => {
    const r = snapRect({ x: 50, y: 50, w: 943, h: 200 }, area, [], 'e');
    expect(r).toEqual({ x: 50, y: 50, w: 950, h: 200 });
    const w = snapRect({ x: 6, y: 50, w: 300, h: 200 }, area, [], 'w');
    expect(w).toEqual({ x: 0, y: 50, w: 306, h: 200 });
  });
  it('resizes from every edge and corner within the minimum size and the area', () => {
    const start = { x: 100, y: 100, w: 300, h: 200 };
    const min = { w: 200, h: 120 };
    expect(resizeRect(start, 'se', 50, 40, area, min)).toEqual({ x: 100, y: 100, w: 350, h: 240 });
    expect(resizeRect(start, 'nw', -30, -20, area, min)).toEqual({ x: 70, y: 80, w: 330, h: 220 });
    // not below the minimum size (the opposite edge stays put)
    expect(resizeRect(start, 'w', 250, 0, area, min)).toEqual({ x: 200, y: 100, w: 200, h: 200 });
    expect(resizeRect(start, 'n', 0, 500, area, min)).toEqual({ x: 100, y: 180, w: 300, h: 120 });
    // not out of the area
    expect(resizeRect(start, 'e', 5000, 0, area, min).w).toBe(900);
    expect(resizeRect(start, 'nw', -500, -500, area, min)).toEqual({ x: 0, y: 0, w: 400, h: 300 });
  });
  it('dragging the pointer to a screen edge offers halves and maximize', () => {
    expect(snapZone(2, 300, area)).toBe('left');
    expect(snapZone(998, 300, area)).toBe('right');
    expect(snapZone(500, 1, area)).toBe('top');
    expect(snapZone(500, -40, area)).toBe('top');
    expect(snapZone(500, 300, area)).toBeNull();
    expect(zoneRect('left', area)).toEqual({ x: 0, y: 0, w: 500, h: 600 });
    expect(zoneRect('right', area)).toEqual({ x: 500, y: 0, w: 500, h: 600 });
    expect(zoneRect('top', area)).toEqual({ x: 0, y: 0, w: 1000, h: 600 });
  });
});

describe('free area for the machine view', () => {
  it('is the whole area without windows, null when everything is covered', () => {
    expect(freeArea([], { w: 800, h: 600 })).toEqual({ x: 0, y: 0, w: 800, h: 600 });
    expect(freeArea([{ x: 0, y: 0, w: 800, h: 600 }], { w: 800, h: 600 })).toBeNull();
  });
  it('finds the largest uncovered rectangle', () => {
    // editor on the left 60 %, a panel at the bottom right
    const area = { w: 1000, h: 600 };
    const r = freeArea(
      [
        { x: 0, y: 0, w: 600, h: 600 },
        { x: 600, y: 420, w: 400, h: 180 },
      ],
      area,
    )!;
    expect(r).toEqual({ x: 600, y: 0, w: 400, h: 420 });
  });
  it('prefers the region an object shows biggest in, not just the largest area', () => {
    // a tall thin strip (180 x 600) vs a wide band (820 x 200)
    const r = freeArea(
      [
        { x: 0, y: 0, w: 820, h: 400 },
        { x: 820, y: 400, w: 180, h: 200 },
      ],
      { w: 1000, h: 600 },
      { minW: 100, minH: 100 },
    )!;
    expect(r).toEqual({ x: 0, y: 400, w: 820, h: 200 });
  });
  it('never overlaps a window, and respects the minimum size', () => {
    const obs = [
      { x: 100, y: 50, w: 200, h: 300 },
      { x: 450, y: 0, w: 120, h: 120 },
      { x: 600, y: 300, w: 300, h: 250 },
    ];
    const r = freeArea(obs, { w: 1000, h: 600 }, { minW: 150, minH: 100 })!;
    expect(r.w).toBeGreaterThanOrEqual(150);
    expect(r.h).toBeGreaterThanOrEqual(100);
    for (const o of obs) expect(overlaps(r, o)).toBe(false);
    expect(freeArea(obs, { w: 1000, h: 600 }, { minW: 2000 })).toBeNull();
  });
});

describe('presets', () => {
  it('every preset keeps its windows inside the area, at least their minimum size, without overlaps', () => {
    for (const area of AREAS) {
      for (const p of PRESETS) {
        const l = presetLayout(p.id, area);
        const shown = WIN_IDS.filter((id) => visible(l.wins[id])).map((id) => ({ id, r: displayRect(id, l.wins[id], area) }));
        for (const { id, r } of shown) {
          expect(inside(r, area), `${p.id} ${id} @${area.w}`).toBe(true);
          expect(r.w).toBeGreaterThanOrEqual(WIN_INFO[id].minW);
          expect(r.h).toBeGreaterThanOrEqual(WIN_INFO[id].minH);
        }
        for (const a of shown) for (const b of shown) if (a.id < b.id) expect(overlaps(a.r, b.r), `${p.id} ${a.id}/${b.id} @${area.w}`).toBe(false);
      }
    }
  });
  it('"Logic + machine" (the default) leaves the right part of the screen to the machine', () => {
    for (const area of AREAS) {
      const l = defaultLayout(area);
      expect(WIN_IDS.every((id) => visible(l.wins[id]))).toBe(true);
      const logic = displayRect('logic', l.wins.logic, area);
      expect(logic.x + logic.w).toBeLessThanOrEqual(area.w * 0.62);
      const free = layoutFreeArea(l, area)!;
      expect(free).not.toBeNull();
      expect(free.x).toBeGreaterThanOrEqual(logic.x + logic.w);
      expect(free.w).toBeGreaterThanOrEqual(area.w * 0.35);
      expect(free.h).toBeGreaterThanOrEqual(area.h * 0.5);
      // the toolbox sits next to the logic window
      const tb = displayRect('toolbox', l.wins.toolbox, area);
      expect(tb.x + tb.w).toBeLessThanOrEqual(logic.x);
      expect(logic.x - (tb.x + tb.w)).toBeLessThanOrEqual(8);
    }
  });
  it('"Full editor" covers the screen with the editor; "Machine focus" frees most of it', () => {
    const area = AREAS[2];
    const full = presetLayout('full-editor', area);
    expect(full.wins.machine.min).toBe(true);
    const ff = layoutFreeArea(full, area);
    expect(ff === null || ff.w * ff.h < area.w * area.h * 0.05).toBe(true);
    const focus = presetLayout('machine-focus', area);
    const fr = layoutFreeArea(focus, area)!;
    expect(fr.w * fr.h).toBeGreaterThan(layoutFreeArea(defaultLayout(area), area)!.w * layoutFreeArea(defaultLayout(area), area)!.h);
    expect(focus.wins.organizer.min && focus.wins.toolbox.min).toBe(true);
  });
});

describe('window state', () => {
  const area = { w: 1600, h: 806 };
  it('raise / minimize / close / show and the focused window', () => {
    let l = defaultLayout(area);
    expect(focused(l)).toBe('logic');
    l = raise(l, 'watch');
    expect(focused(l)).toBe('watch');
    l = minimize(l, 'watch');
    expect(focused(l)).toBe('logic');
    l = close(l, 'logic');
    expect(visible(l.wins.logic)).toBe(false);
    expect(focused(l)).toBe('errors');
    l = show(l, 'logic');
    expect(visible(l.wins.logic) && focused(l) === 'logic').toBe(true);
    l = show(l, 'watch');
    expect(l.wins.watch.min).toBe(false);
    expect(focused(l)).toBe('watch');
  });
  it('taskbar: restores, focuses, and minimizes the focused window', () => {
    let l = minimize(defaultLayout(area), 'organizer');
    l = taskbarClick(l, 'organizer');
    expect(visible(l.wins.organizer) && focused(l) === 'organizer').toBe(true);
    l = taskbarClick(l, 'organizer');
    expect(l.wins.organizer.min).toBe(true);
    l = taskbarClick(l, 'watch');
    expect(focused(l)).toBe('watch');
    l = taskbarClick(close(l, 'errors'), 'errors');
    expect(visible(l.wins.errors) && focused(l) === 'errors').toBe(true);
  });
  it('maximize keeps the normal rectangle for restore; a move un-maximizes', () => {
    const l0 = defaultLayout(area);
    const l1 = toggleMax(l0, 'watch');
    expect(l1.wins.watch.max).toBe(true);
    const l2 = toggleMax(l1, 'watch');
    expect(displayRect('watch', l2.wins.watch, area)).toEqual(displayRect('watch', l0.wins.watch, area));
    const l3 = setRect(l1, 'watch', { x: 10, y: 10, w: 400, h: 300 }, area);
    expect(l3.wins.watch.max).toBe(false);
  });
});

describe('persistence', () => {
  const area = { w: 1600, h: 806 };
  it('round-trips a layout', () => {
    let l: Layout = defaultLayout(area);
    l = toggleMax(minimize(raise(l, 'watch'), 'toolbox'), 'machine');
    l = { ...l, opacity: 0.85 };
    expect(parseLayout(serializeLayout(l))).toEqual(l);
  });
  it('stores in and loads from storage, quietly surviving storage errors', () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const l = presetLayout('machine-focus', area);
    storeLayout(storage, l);
    expect(mem.has(LAYOUT_KEY)).toBe(true);
    expect(loadLayout(storage)).toEqual(l);
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(loadLayout(broken)).toBeNull();
    expect(() => storeLayout(broken, l)).not.toThrow();
    expect(loadLayout(null)).toBeNull();
  });
  it('rejects anything that is not a usable layout', () => {
    const good = JSON.parse(serializeLayout(defaultLayout(area)));
    const bad = (f: (v: typeof good) => void) => {
      const v = structuredClone(good);
      f(v);
      return parseLayout(JSON.stringify(v));
    };
    expect(parseLayout(null)).toBeNull();
    expect(parseLayout('not json')).toBeNull();
    expect(parseLayout('[]')).toBeNull();
    expect(bad((v) => (v.v = 99))).toBeNull();
    expect(bad((v) => delete v.wins.logic)).toBeNull();
    expect(bad((v) => (v.wins.logic.x = 'a'))).toBeNull();
    expect(bad((v) => (v.wins.logic.w = 0))).toBeNull();
    expect(bad((v) => (v.wins.logic.y = 7))).toBeNull();
    expect(bad((v) => (v.wins.logic.w = Number.NaN))).toBeNull();
    expect(bad((v) => (v.wins.logic.open = 1))).toBeNull();
  });
  it('repairs the stacking order and the opacity', () => {
    const good = JSON.parse(serializeLayout(defaultLayout(area)));
    good.z = ['logic', 'logic', 'nope', 3];
    good.opacity = 7;
    const l = parseLayout(JSON.stringify(good))!;
    expect([...l.z].sort()).toEqual([...WIN_IDS].sort());
    expect(l.z[l.z.length - 1]).toBe('logic');
    expect(l.opacity).toBe(1);
  });
});
