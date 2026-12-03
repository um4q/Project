/** Types shared by the workstation components. */
import type { DownloadResult, ProjectDef } from '../../plc';
import type { Bay } from '../../sim/bay';

export type WsTab =
  | { kind: 'routine'; program: string; routine: string }
  | { kind: 'tags'; scope: string | null }
  | { kind: 'module'; slot: number }
  | { kind: 'aoi'; name: string };

export type ToastKind = 'ok' | 'err' | 'info';

/** Callbacks and shared state handed to every workstation pane. */
export interface WsApi {
  bay: Bay;
  /** Replace the editor project (marks the bay dirty) and re-render */
  apply(p: ProjectDef): void;
  toast(msg: string, kind?: ToastKind): void;
  /** In-app confirmation dialog */
  ask(msg: string, yes: () => void, yesLabel?: string): void;
  openRoutine(program: string, routine: string, rung?: number): void;
  openTags(scope: string | null): void;
  openModule(slot: number): void;
  /** Open an Add-On Instruction definition (read-only viewer) */
  openAoi(name: string): void;
  addWatch(path: string): void;
  /** Verify result of the current editor project */
  verify: DownloadResult;
}

export function tabKey(t: WsTab): string {
  switch (t.kind) {
    case 'routine':
      return `r:${t.program}/${t.routine}`.toLowerCase();
    case 'tags':
      return `t:${t.scope ?? ''}`.toLowerCase();
    case 'module':
      return `m:${t.slot}`;
    case 'aoi':
      return `a:${t.name}`.toLowerCase();
  }
}

export function tabTitle(t: WsTab): string {
  switch (t.kind) {
    case 'routine':
      return t.routine;
    case 'tags':
      return t.scope ? `Program Tags - ${t.scope}` : 'Controller Tags';
    case 'module':
      return `Module [${t.slot}]`;
    case 'aoi':
      return `${t.name} (AOI)`;
  }
}
