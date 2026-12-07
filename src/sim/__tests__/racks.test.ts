/**
 * Bay racks: the bytronic bay has the trainee's controller and embedded I/O,
 * every other bay keeps the standard 7-slot rack and its field wiring exactly,
 * and every bay's default built-in project verifies and downloads.
 */
import { describe, expect, it } from 'vitest';
import { Controller, DEFAULT_CONTROLLER_CATALOG, catalogEntry, defaultChannels, scaleToEngineering, type ModuleDef, type TagDef } from '../../plc';
import { Bay } from '../bay';
import { MACHINES } from '../machines';
import { BYTRONICS_MC1_PRESET_ID, LAB10_PRESET_ID } from '../machines/bytronic';
import { defaultPreset, machinePresets } from '../presets';
import { bytronicsMc1Project, COMPACT_EMBEDDED_CONTROLLER } from '../projects/bytronicsMc1';
import { SLOT, aliasesByAddress, ioTags, rackLayout, rackMismatches, rackModules, sampleProject, starterProject } from '../rack';
import type { MachineDef } from '../types';
import { BAY_LAYOUT } from '../world';

const others = Object.values(MACHINES).filter((d) => d.kind !== 'bytronic');

/** The standard rack exactly as it was generated before machines could have their own rack. */
function legacyModules(def: MachineDef): ModuleDef[] {
  const ai = defaultChannels(catalogEntry('LX-IF4')!);
  for (const a of def.io.analogIn ?? []) ai[a.channel] = { range: a.range, lowEng: a.lowEng, highEng: a.highEng, units: a.units };
  const ao = defaultChannels(catalogEntry('LX-OF2')!);
  for (const a of def.io.analogOut ?? []) ao[a.channel] = { range: a.range, lowEng: a.lowEng, highEng: a.highEng, units: a.units };
  return [
    { slot: 1, catalog: 'LX-IQ16', description: `${def.title} inputs` },
    { slot: 2, catalog: 'LX-OB16', description: `${def.title} outputs` },
    { slot: 3, catalog: 'LX-IQ16', description: 'Spare inputs' },
    { slot: 4, catalog: 'LX-OB16', description: 'Spare outputs' },
    { slot: 5, catalog: 'LX-IF4', description: 'Analog inputs', channels: ai },
    { slot: 6, catalog: 'LX-OF2', description: 'Analog outputs', channels: ao },
  ];
}

function legacyTags(def: MachineDef): TagDef[] {
  const tags: TagDef[] = [];
  for (const p of def.io.inputs) tags.push({ name: p.tag, dataType: 'BOOL', alias: `Local:1:I.Data.${p.point}`, description: p.description });
  for (const p of def.io.outputs) tags.push({ name: p.tag, dataType: 'BOOL', alias: `Local:2:O.Data.${p.point}`, description: p.description });
  for (const a of def.io.analogIn ?? [])
    tags.push({ name: a.tag, dataType: 'REAL', alias: `Local:5:I.Ch${a.channel}Data`, description: `${a.description} (${a.lowEng}..${a.highEng} ${a.units})` });
  for (const a of def.io.analogOut ?? [])
    tags.push({ name: a.tag, dataType: 'REAL', alias: `Local:6:O.Ch${a.channel}Data`, description: `${a.description} (${a.lowEng}..${a.highEng} ${a.units})` });
  return tags;
}

describe('bay racks', () => {
  it('SLOT is the standard rack', () => {
    expect(SLOT).toEqual({ DI: 1, DO: 2, DI_SPARE: 3, DO_SPARE: 4, AI: 5, AO: 6 });
  });

  for (const def of others) {
    it(`${def.title}: the standard 7-slot rack, unchanged`, () => {
      expect(def.rack).toBeUndefined();
      const layout = rackLayout(def);
      expect(layout.slots).toEqual({ di: 1, do: 2, ai: 5, ao: 6 });
      expect(layout.deviceScaling).toBeFalsy();
      expect(rackModules(def)).toEqual(legacyModules(def));
      expect(ioTags(def)).toEqual(legacyTags(def));
      const p = starterProject(def);
      expect(p.controller.catalog).toBe(DEFAULT_CONTROLLER_CATALOG);
      expect(p.controller.name).toMatch(/_PLC$/);
      expect(p.modules).toEqual(legacyModules(def));
    });

    it(`${def.title}: field wiring on the standard slots (inputs 1, outputs 2, analog 5 / 6)`, () => {
      const bay = new Bay('t', def, { x: 0, z: 0, rotationY: 0 });
      expect(bay.loadSample(false).ok).toBe(true);
      const io = bay.controller.io;
      for (const p of [0, 3, 15]) {
        bay.io.setInput(p, true);
        expect(io.getInput(SLOT.DI, p)).toBe(true);
        expect(bay.io.getInput(p)).toBe(true);
        bay.io.setInput(p, false);
        expect(io.getInput(SLOT.DI, p)).toBe(false);
      }
      expect(io.slot(SLOT.DI_SPARE)!.inputs).toBe(0);
      // outputs: what the controller drives on slot 2
      bay.controller.setMode('RUN');
      bay.controller.io.addForce('Local:2:O.Data.1', 1);
      bay.controller.io.forcesEnabled = true;
      bay.controller.scan();
      expect(bay.io.getOutput(1)).toBe(io.getOutput(SLOT.DO, 1));
      expect(bay.io.getOutput(1)).toBe(true);
      expect(bay.io.getOutput(2)).toBe(false);
      // analog in: engineering value through slot 5's channel configuration
      for (const a of def.io.analogIn ?? []) {
        const mid = (a.lowEng + a.highEng) / 2;
        bay.io.setAnalogIn(a.channel, mid);
        expect(scaleToEngineering(io.channelConfig(SLOT.AI, a.channel)!, io.slot(SLOT.AI)!.analogIn[a.channel]).value).toBeCloseTo(mid, 6);
      }
      // analog out: signal of slot 6 scaled back with its channel configuration
      for (const a of def.io.analogOut ?? []) {
        const cfg = io.channelConfig(SLOT.AO, a.channel)!;
        expect(bay.io.getAnalogOut(a.channel)).toBeCloseTo(scaleToEngineering(cfg, io.getAnalogOutput(SLOT.AO, a.channel)).value, 9);
      }
    });
  }

  it('Bytronic: the replica controller Template with the embedded I/O; inputs and outputs on Local:1, analog on Local:2', () => {
    const def = MACHINES.bytronic;
    const replica = bytronicsMc1Project();
    const layout = rackLayout(def);
    expect(layout.controller).toEqual({ name: 'Template', catalog: COMPACT_EMBEDDED_CONTROLLER });
    expect(layout.modules).toEqual(replica.modules);
    expect(layout.slots).toEqual({ di: 1, do: 1, ai: 2, ao: 2 });
    // the starter project: Template, the embedded modules (gauge channel configured) and the I/O aliases
    const p = starterProject(def);
    expect(p.controller).toMatchObject({ name: 'Template', catalog: COMPACT_EMBEDDED_CONTROLLER });
    expect(p.modules!.map(({ channels: _c, ...m }) => m)).toEqual(replica.modules);
    expect(p.modules![1].channels![0]).toEqual({ range: '0-5V', lowEng: 30, highEng: 35, units: 'mm' });
    expect(p.tags!.find((t) => t.name === 'Gauge_Head')!.alias).toBe('Local:2:I.Ch0Data');
    expect(p.tags!.find((t) => t.name === 'E_Stop')!.alias).toBe('Local:1:I.Data.12');
    expect(p.tags!.find((t) => t.name === 'Stack_Red')!.alias).toBe('Local:1:O.Data.8');
    expect(new Controller().verify(p).errors).toEqual([]);

    const bay = new Bay('bay2', def, { x: 0, z: 0, rotationY: 0 });
    expect(bay.rack).toBe(def.rack);
    expect(bay.loadDefault(false).ok).toBe(true);
    const io = bay.controller.io;
    bay.io.setInput(7, true);
    expect(io.getInput(1, 7)).toBe(true);
    expect(bay.controller.readBool('STOP')).toBe(false); // not scanned yet
    bay.controller.setMode('RUN');
    bay.controller.scan();
    expect(bay.controller.readBool('STOP')).toBe(true);
    io.addForce('BELT_CONVEYOR', 1);
    io.forcesEnabled = true;
    bay.controller.scan();
    expect(bay.io.getOutput(4)).toBe(true);
    expect(io.getOutput(1, 4)).toBe(true);
  });

  it('Bytronic presets: BytronicsMc_1 (default) and the Lab 10 sample; Load Sample is the Lab 10 sample', () => {
    const def = MACHINES.bytronic;
    const ps = machinePresets(def);
    expect(ps.map((p) => [p.id, p.name, !!p.default])).toEqual([
      [BYTRONICS_MC1_PRESET_ID, 'BytronicsMc_1', true],
      [LAB10_PRESET_ID, 'Lab 10 sample', false],
      ['bytronicsMc2', 'BytronicsMc_2', false],
    ]);
    expect(ps[0].description).toMatch(/original project/);
    expect(ps[1].description).toBe('LogixSim sample solution: sorts, assembles, gauges and rejects');
    expect(ps[0].project()).toEqual(bytronicsMc1Project());
    expect(ps[1].project()).toEqual(sampleProject(def));
    const bay = new Bay('bay2', def, { x: 0, z: 0, rotationY: 0 });
    expect(bay.project).toEqual(bytronicsMc1Project());
    expect(bay.loadPreset(LAB10_PRESET_ID, false).ok).toBe(true);
    expect(bay.project).toEqual(sampleProject(def));
    expect(bay.loadSample(true).ok).toBe(true);
    expect(bay.controller.project!.programs[0].routines[0]).toEqual(sampleProject(def).programs[0].routines[0]);
    expect(def.description).toMatch(/^Replicates BytronicsMc_1, the trainee's original project\./);
  });

  it('every bay: the default built-in project verifies and downloads', () => {
    for (const b of BAY_LAYOUT) {
      const def = MACHINES[b.kind];
      const preset = defaultPreset(def);
      const v = new Controller().verify(preset.project());
      expect(v.errors.map((e) => e.message), `${b.id} ${preset.name}`).toEqual([]);
      const c = new Controller();
      expect(c.download(preset.project()).ok, `${b.id} ${preset.name}`).toBe(true);
      const bay = new Bay(b.id, def, b.placement);
      expect(bay.loadDefault(true).ok, b.id).toBe(true);
      expect(bay.controller.mode, b.id).toBe('RUN');
      for (const p of machinePresets(def)) expect(new Controller().verify(p.project()).errors, `${b.id} ${p.id}`).toEqual([]);
    }
  });

  describe('projects made for other hardware', () => {
    const place = { x: 0, z: 0, rotationY: 0 };
    /** Bay 2's project as the previous version saved it: the standard 7-slot rack on an LX-C30. */
    const legacyBay2 = () => sampleProject({ ...MACHINES.bytronic, rack: undefined, presets: undefined });

    it('every built-in and starter project fits its own bay', () => {
      for (const def of Object.values(MACHINES)) {
        const rack = rackLayout(def);
        for (const p of [starterProject(def), sampleProject(def), ...machinePresets(def).map((x) => x.project())]) expect(rackMismatches(p, rack), def.title).toEqual([]);
      }
    });

    it('bay 2 refuses a standard-rack project and keeps running BytronicsMc_1', () => {
      const bay = new Bay('bay2', MACHINES.bytronic, place);
      expect(bay.loadDefault(true).ok).toBe(true);
      const running = bay.controller.project;
      const res = bay.download(legacyBay2(), true);
      expect(res.ok).toBe(false);
      const msgs = res.errors.map((e) => e.message);
      expect(msgs[0]).toBe(
        `Wrong controller type: the project is for '${DEFAULT_CONTROLLER_CATALOG}', but this bay's controller is '${COMPACT_EMBEDDED_CONTROLLER}'. Open a project made for this machine.`,
      );
      expect(msgs).toContain("Module mismatch in slot 1: the project has 'LX-IQ16', but this bay has 'LX-E16DIO' in slot 1.");
      expect(msgs).toContain("Module mismatch in slot 3: the project has 'LX-IQ16', but slot 3 of this bay's rack is empty.");
      expect(msgs).toHaveLength(7); // controller + slots 1..6
      expect(res.errors.every((e) => e.severity === 'error')).toBe(true);
      // nothing changed: same program, still in Run, editor project untouched
      expect(bay.controller.project).toBe(running);
      expect(bay.controller.mode).toBe('RUN');
      expect(bay.project).toEqual(bytronicsMc1Project());
      expect(bay.dirty).toBe(false);
      expect(bay.hardwareErrors(legacyBay2())).toEqual(res.errors);
      expect(bay.hardwareErrors()).toEqual([]);
    });

    it('a standard bay refuses BytronicsMc_1 (other controller, embedded modules)', () => {
      const bay = new Bay('bay1', MACHINES.threeMotor, place);
      expect(bay.loadDefault(true).ok).toBe(true);
      const res = bay.download(bytronicsMc1Project(), true);
      expect(res.ok).toBe(false);
      expect(res.errors.map((e) => e.message)).toEqual([
        `Wrong controller type: the project is for '${COMPACT_EMBEDDED_CONTROLLER}', but this bay's controller is '${DEFAULT_CONTROLLER_CATALOG}'. Open a project made for this machine.`,
        "Module mismatch in slot 1: the project has 'LX-E16DIO', but this bay has 'LX-IQ16' in slot 1.",
        "Module mismatch in slot 2: the project has 'LX-E4AI2AO', but this bay has 'LX-OB16' in slot 2.",
      ]);
      expect(bay.controller.project!.controller.catalog).toBe(DEFAULT_CONTROLLER_CATALOG);
      expect(bay.controller.mode).toBe('RUN');
    });

    it('module names, descriptions, channel setup, catalog case and left-out modules are fine; a swapped or extra module is not', () => {
      const def = MACHINES.batchTank;
      const rack = rackLayout(def);
      const ok = sampleProject(def);
      ok.controller.catalog = DEFAULT_CONTROLLER_CATALOG.toUpperCase();
      ok.modules = ok.modules!.filter((m) => m.slot !== SLOT.DI_SPARE && m.slot !== SLOT.DO_SPARE);
      ok.modules[0] = { ...ok.modules[0], name: 'Inputs', description: 'Renamed', catalog: 'lx-iq16' };
      ok.modules.find((m) => m.slot === SLOT.AI)!.channels![0] = { range: '4-20mA', lowEng: 0, highEng: 1, units: 'x' };
      expect(rackMismatches(ok, rack)).toEqual([]);
      const bay = new Bay('bay4', def, place);
      expect(bay.download(ok, true).ok).toBe(true);

      const swapped = sampleProject(def);
      swapped.modules!.find((m) => m.slot === SLOT.DO_SPARE)!.catalog = 'LX-IQ16';
      expect(rackMismatches(swapped, rack).map((e) => e.message)).toEqual(["Module mismatch in slot 4: the project has 'LX-IQ16', but this bay has 'LX-OB16' in slot 4."]);
      const extra = sampleProject(def);
      extra.modules!.push({ slot: 7, catalog: 'LX-IQ16' });
      expect(rackMismatches(extra, rack).map((e) => e.message)).toEqual(["Module mismatch in slot 7: the project has 'LX-IQ16', but slot 7 of this bay's rack is empty."]);
      expect(bay.download(extra, true).ok).toBe(false);
      // a project that names no controller type is checked module by module only
      const bare = sampleProject(def);
      delete bare.controller.catalog;
      expect(rackMismatches(bare, rack)).toEqual([]);
      expect(rackMismatches({ ...bare, modules: bytronicsMc1Project().modules }, rack)).toHaveLength(2);
    });
  });

  it('aliasesByAddress: alias tags by address (lower case), controller scope first, first alias wins', () => {
    const p = bytronicsMc1Project();
    p.tags!.push({ name: 'Second_Name', dataType: 'BOOL', alias: 'Local:1:I.Data.0' });
    p.programs[0].tags = [
      { name: 'Prog_Alias', dataType: 'BOOL', alias: 'Local:1:I.Data.9' },
      { name: 'Prog_Shadow', dataType: 'BOOL', alias: 'LOCAL:1:O.DATA.0' },
    ];
    const m = aliasesByAddress(p);
    expect(m.size).toBe(15);
    expect(m.get('local:1:i.data.0')).toBe('CHAIN_PEG_DETECT');
    expect(m.get('local:1:o.data.0')).toBe('CHAIN_CONVEYOR');
    expect(m.get('local:1:i.data.9')).toBe('Prog_Alias');
    expect(m.get('local:2:i.ch0data')).toBeUndefined();
    expect(aliasesByAddress(null).size).toBe(0);
  });
});
