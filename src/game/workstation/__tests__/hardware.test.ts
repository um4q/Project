/**
 * Hardware fit in the workstation: the header chip, the Open dialog badge,
 * Verify with the bay's hardware check and the messages of a refused download.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONTROLLER_CATALOG, type ProjectDef } from '../../../plc';
import { Bay } from '../../../sim/bay';
import { MACHINES } from '../../../sim/machines';
import { COMPACT_EMBEDDED_CONTROLLER, bytronicsMc1Project } from '../../../sim/projects/bytronicsMc1';
import { rackLayout, sampleProject } from '../../../sim/rack';
import { World } from '../../../sim/world';
import { baySaveState, saveLabel } from '../saveActions';
import { downloadRefusal, hardwareBadge, hardwareChip, hardwareMismatch, hardwareSummary, verifyForBay } from '../hardware';

const place = { x: 0, z: 0, rotationY: 0 };
/** A bay 2 project from before bay 2 had its own rack: standard controller and 7-slot rack. */
const legacyBay2 = (): ProjectDef => sampleProject({ ...MACHINES.bytronic, rack: undefined, presets: undefined });
const bay2Rack = () => rackLayout(MACHINES.bytronic);
const standardRack = () => rackLayout(MACHINES.threeMotor);

describe('hardware fit of a project', () => {
  it('a project that fits has no mismatch, chip or badge', () => {
    expect(hardwareMismatch(bytronicsMc1Project(), bay2Rack())).toBeNull();
    expect(hardwareChip(bytronicsMc1Project(), bay2Rack())).toBeNull();
    expect(hardwareBadge(sampleProject(MACHINES.bytronic), bay2Rack())).toBeNull();
    expect(hardwareBadge(sampleProject(MACHINES.traffic), standardRack())).toBeNull();
  });

  it('another controller: "made for a different controller" chip and "other machine: <catalog>" badge', () => {
    const m = hardwareMismatch(legacyBay2(), bay2Rack())!;
    expect(m).toMatchObject({ otherController: true, catalog: DEFAULT_CONTROLLER_CATALOG });
    expect(m.errors).toHaveLength(7);

    const chip = hardwareChip(legacyBay2(), bay2Rack())!;
    expect(chip.text).toBe('Hardware mismatch: made for a different controller');
    expect(chip.title).toContain(COMPACT_EMBEDDED_CONTROLLER);
    expect(chip.title).toContain(`Wrong controller type: the project is for '${DEFAULT_CONTROLLER_CATALOG}'`);
    expect(chip.title).toContain("- Module mismatch in slot 1: the project has 'LX-IQ16', but this bay has 'LX-E16DIO' in slot 1.");

    const badge = hardwareBadge(legacyBay2(), bay2Rack())!;
    expect(badge.text).toBe(`other machine: ${DEFAULT_CONTROLLER_CATALOG}`);
    expect(badge.title).toMatch(/^Made for other hardware\. Opening it loads it into the editor only/);
    expect(badge.title).toContain("slot 3 of this bay's rack is empty");

    // the other way round: BytronicsMc_1 on a standard bay
    expect(hardwareBadge(bytronicsMc1Project(), standardRack())!.text).toBe(`other machine: ${COMPACT_EMBEDDED_CONTROLLER}`);
  });

  it('same controller, other modules: "different rack" chip and "other rack" badge', () => {
    const p = sampleProject(MACHINES.traffic);
    p.modules!.find((m) => m.slot === 4)!.catalog = 'LX-IQ16';
    expect(hardwareMismatch(p, standardRack())).toMatchObject({ otherController: false });
    expect(hardwareChip(p, standardRack())!.text).toBe('Hardware mismatch: made for a different rack');
    expect(hardwareBadge(p, standardRack())).toEqual({
      text: 'other rack',
      title:
        "Made for other hardware. Opening it loads it into the editor only: this bay refuses the download.\n- Module mismatch in slot 4: the project has 'LX-IQ16', but this bay has 'LX-OB16' in slot 4.",
    });
    // no controller type: checked module by module, never "other machine"
    delete p.controller.catalog;
    expect(hardwareBadge(p, standardRack())!.text).toBe('other rack');
  });

  it('hardwareSummary: the first message and how many more', () => {
    const errs = hardwareMismatch(legacyBay2(), bay2Rack())!.errors;
    expect(hardwareSummary(errs)).toBe(`${errs[0].message} (+6 more in the Errors pane)`);
    expect(hardwareSummary(errs.slice(0, 1))).toBe(errs[0].message);
    expect(hardwareSummary([])).toBe('');
  });
});

describe('verify and download in a bay', () => {
  it('verifyForBay adds the hardware errors (first) to the verify result', () => {
    const bay = new Bay('bay2', MACHINES.bytronic, place);
    bay.loadDefault(true);
    expect(verifyForBay(bay)).toMatchObject({ ok: true, errors: [] });

    const legacy = legacyBay2();
    const v = verifyForBay(bay, legacy);
    const hw = bay.hardwareErrors(legacy);
    expect(v.ok).toBe(false);
    expect(v.errors.slice(0, hw.length)).toEqual(hw);
    // the project itself verifies: the hardware errors are all there is
    expect(v.errors).toHaveLength(hw.length);
    expect(bay.controller.verify(structuredClone(legacy)).ok).toBe(true);

    // an editor project that does not fit is checked by default
    bay.edit(legacy);
    expect(verifyForBay(bay).errors).toEqual(hw);

    // verify errors of the project follow the hardware errors
    const broken = legacyBay2();
    (broken.programs[0].routines[0] as { rungs: { text: string }[] }).rungs.push({ text: 'XIC(No_Such_Bit)OTE(Running);' });
    const vb = verifyForBay(bay, broken);
    expect(vb.errors.length).toBeGreaterThan(hw.length);
    expect(vb.errors.slice(hw.length).some((e) => /No_Such_Bit/.test(e.message))).toBe(true);
  });

  it('downloadRefusal names the hardware reason, else counts the errors', () => {
    const bay = new Bay('bay2', MACHINES.bytronic, place);
    const hw = bay.hardwareErrors(legacyBay2());
    const msg = downloadRefusal(hw, hw);
    expect(msg).toBe(`Download refused - the project does not fit this bay's hardware. ${hw[0].message} (+6 more in the Errors pane)`);
    expect(msg).not.toMatch(/\d+ error\(s\)/);
    expect(downloadRefusal([{ severity: 'error', message: 'x' }, { severity: 'error', message: 'y' }], [])).toBe('Download refused: 2 error(s). Fix them and download again.');
    // the bay refuses it with the same errors
    expect(bay.download(legacyBay2(), true).errors).toEqual(hw);
  });
});

describe('a refused restore at startup', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('an old bay 2 autosave stays in the editor, BytronicsMc_1 runs, and the header shows the mismatch', () => {
    const data: Record<string, string> = { 'logixsim.bay.bay2': JSON.stringify(legacyBay2()) };
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (k in data ? data[k] : null),
      setItem: (k: string, v: string) => void (data[k] = v),
      removeItem: (k: string) => void delete data[k],
    });
    const world = new World({ restore: true });
    const bay = world.bay('bay2')!;
    expect(bay.controller.mode).toBe('RUN');
    expect(bay.controller.project?.controller.catalog).toBe(COMPACT_EMBEDDED_CONTROLLER);
    expect(bay.project.controller.catalog).toBe(DEFAULT_CONTROLLER_CATALOG);
    // without the chip the header would only read 'BytronicsMc_1 (built-in) *'
    expect(saveLabel(baySaveState(bay))).toBe('BytronicsMc_1 (built-in) *');
    expect(hardwareChip(bay.project, bay.rack)?.text).toBe('Hardware mismatch: made for a different controller');
    expect(verifyForBay(bay).errors.map((e) => e.message)[0]).toMatch(/^Wrong controller type/);
    // the other bays fit their racks
    for (const b of world.bays) if (b !== bay) expect(hardwareChip(b.project, b.rack)).toBeNull();
  });
});
