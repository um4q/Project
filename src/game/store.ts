/** UI / game state (not simulation state). */
import { create } from 'zustand';

export type Overlay = 'none' | 'workstation' | 'tablet' | 'pause';
export type Quality = 'low' | 'medium' | 'high';

export interface Settings {
  mouseSensitivity: number;
  fov: number;
  quality: Quality;
}

export interface GameState {
  overlay: Overlay;
  /** Bay whose workstation is open */
  workstationBay: string | null;
  /** Bay the player is standing in / nearest to (HUD, tablet) */
  nearBay: string | null;
  /** Interact prompt under the crosshair, e.g. "E  Start (N/O)" */
  prompt: string | null;
  /** True while the pointer is locked (first-person look active) */
  locked: boolean;
  settings: Settings;
  openWorkstation(bayId: string): void;
  openTablet(): void;
  openPause(): void;
  closeOverlay(): void;
  setPrompt(p: string | null): void;
  setNearBay(id: string | null): void;
  setLocked(v: boolean): void;
  setSettings(s: Partial<Settings>): void;
}

const SETTINGS_KEY = 'logixsim.settings';

function loadSettings(): Settings {
  const d: Settings = { mouseSensitivity: 1, fov: 70, quality: 'high' };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...d, ...JSON.parse(raw) } : d;
  } catch {
    return d;
  }
}

export const useGame = create<GameState>((set, get) => ({
  overlay: 'none',
  workstationBay: null,
  nearBay: null,
  prompt: null,
  locked: false,
  settings: loadSettings(),
  openWorkstation: (bayId) => set({ overlay: 'workstation', workstationBay: bayId, prompt: null }),
  openTablet: () => set({ overlay: 'tablet', prompt: null }),
  openPause: () => set({ overlay: 'pause', prompt: null }),
  closeOverlay: () => set({ overlay: 'none' }),
  setPrompt: (p) => {
    if (get().prompt !== p) set({ prompt: p });
  },
  setNearBay: (id) => {
    if (get().nearBay !== id) set({ nearBay: id });
  },
  setLocked: (v) => set({ locked: v }),
  setSettings: (s) => {
    const settings = { ...get().settings, ...s };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* ignore */
    }
    set({ settings });
  },
}));
