/**
 * Hardware fit of a project in a bay, for the workstation (pure, no React):
 * where a project does not fit the bay's controller and rack (see
 * rackMismatches), the header chip, the Open dialog badge and the messages of
 * a refused Open or download. Verify in the workstation includes these errors.
 */
import type { DownloadResult, ProjectDef, VerifyError } from '../../plc';
import type { Bay } from '../../sim/bay';
import { rackMismatches } from '../../sim/rack';
import type { RackLayout } from '../../sim/types';

/** Short text with the details on hover. */
export interface HardwareNote {
  text: string;
  title: string;
}

/** How a project does not fit a rack. */
export interface HardwareMismatch {
  /** The download errors (see rackMismatches) */
  errors: VerifyError[];
  /** The project names another controller catalog than the bay's */
  otherController: boolean;
  /** The project's controller catalog, if it names one */
  catalog?: string;
}

const sameCatalog = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Where `project` does not fit `rack`; null when it fits. */
export function hardwareMismatch(project: ProjectDef, rack: RackLayout): HardwareMismatch | null {
  const errors = rackMismatches(project, rack);
  if (!errors.length) return null;
  const c: unknown = project.controller?.catalog;
  const catalog = (typeof c === 'string' && c.trim()) || undefined;
  return { errors, otherController: !!catalog && !sameCatalog(catalog, rack.controller.catalog), catalog };
}

/**
 * The first hardware error, and how many more there are:
 * "Wrong controller type: ... (+6 more in the Errors pane)".
 */
export function hardwareSummary(errors: readonly VerifyError[]): string {
  if (!errors.length) return '';
  const more = errors.length - 1;
  return `${errors[0].message}${more > 0 ? ` (+${more} more in the Errors pane)` : ''}`;
}

const listed = (errors: readonly VerifyError[]) => errors.map((e) => `- ${e.message}`).join('\n');

/**
 * Header chip of the workstation when the editor project does not fit the
 * bay's hardware: "Hardware mismatch: made for a different controller" (or
 * rack), with every reason on hover. Null when it fits.
 */
export function hardwareChip(project: ProjectDef, rack: RackLayout): HardwareNote | null {
  const m = hardwareMismatch(project, rack);
  if (!m) return null;
  return {
    text: `Hardware mismatch: made for a different ${m.otherController ? 'controller' : 'rack'}`,
    title:
      `The project in the editor does not fit this bay's ${rack.controller.catalog} and its rack, so it cannot be downloaded here:\n${listed(m.errors)}\n` +
      'Open a project made for this machine (Open…), or start a New program.',
  };
}

/**
 * Open dialog badge of a save file that does not fit the bay's rack:
 * "other machine: <controller catalog>", or "other rack" when only the modules
 * differ, with the reasons on hover. Null when it fits.
 */
export function hardwareBadge(project: ProjectDef, rack: RackLayout): HardwareNote | null {
  const m = hardwareMismatch(project, rack);
  if (!m) return null;
  return {
    text: m.otherController ? `other machine: ${m.catalog}` : 'other rack',
    title: `Made for other hardware. Opening it loads it into the editor only: this bay refuses the download.\n${listed(m.errors)}`,
  };
}

/**
 * Verify of a project in a bay: the controller's verify plus the bay's
 * hardware check (hardware errors first). Download is refused unless it is ok.
 */
export function verifyForBay(bay: Bay, project: ProjectDef = bay.project): DownloadResult {
  const v = bay.controller.verify(structuredClone(project));
  const hw = bay.hardwareErrors(project);
  return hw.length ? { ok: false, errors: [...hw, ...v.errors], warnings: v.warnings } : v;
}

/** Toast of a refused download: the hardware reason when there is one, else the verify error count. */
export function downloadRefusal(errors: readonly VerifyError[], hardwareErrors: readonly VerifyError[]): string {
  if (hardwareErrors.length) return `Download refused - the project does not fit this bay's hardware. ${hardwareSummary(hardwareErrors)}`;
  return `Download refused: ${errors.length} error(s). Fix them and download again.`;
}
