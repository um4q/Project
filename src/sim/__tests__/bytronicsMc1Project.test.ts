import { describe, it, expect } from 'vitest';
import { Controller, CONTROLLER_CATALOG, catalogEntry, controllerCatalogEntry, type TagDef } from '../../plc';
import { bytronicsMc1Project, BYTRONICS_MC1_RUNGS, BYTRONICS_MC1_IO, COMPACT_EMBEDDED_CONTROLLER, DT1_DESCRIPTION, EMBEDDED_AIO, EMBEDDED_DIO } from '../projects/bytronicsMc1';

const IN = { CHAIN_PEG_DETECT: 0, START: 6, STOP: 7 } as const;
const OUT = { CHAIN_CONVEYOR: 0, BELT_CONVEYOR: 4 } as const;

function downloaded(): Controller {
  const c = new Controller();
  const res = c.download(bytronicsMc1Project());
  if (!res.ok) throw new Error('Download failed:\n' + res.errors.map((e) => e.message).join('\n'));
  return c;
}

function running(): Controller {
  const c = downloaded();
  expect(c.setMode('RUN')).toBeNull();
  return c;
}

const scan = (c: Controller, n = 1) => {
  for (let i = 0; i < n; i++) c.scan();
};

describe('BytronicsMc_1 replica: catalogs', () => {
  it('controller and embedded modules are known catalog entries', () => {
    expect(CONTROLLER_CATALOG.map((e) => e.catalog)).toEqual(['LX-C30 Compact Controller', COMPACT_EMBEDDED_CONTROLLER]);
    expect(catalogEntry(EMBEDDED_DIO)?.kind).toBe('DIO');
    expect(catalogEntry(EMBEDDED_AIO)?.kind).toBe('AIO');
    const p = bytronicsMc1Project();
    expect(p.controller.catalog).toBe(COMPACT_EMBEDDED_CONTROLLER);
    expect(controllerCatalogEntry(p.controller.catalog)?.embeddedModules).toEqual(p.modules!.map((m) => ({ slot: m.slot, catalog: m.catalog })));
  });

  it('verify accepts any controller catalog string', () => {
    const p = bytronicsMc1Project();
    p.controller.catalog = 'Some Other Controller';
    expect(new Controller().verify(p).errors).toEqual([]);
  });
});

describe('BytronicsMc_1 replica: data read from the archive', () => {
  it('64 controller tags; modules with their names only (no descriptions in the original)', () => {
    const p = bytronicsMc1Project();
    expect(p.tags).toHaveLength(64);
    expect(p.modules).toEqual([
      { slot: 1, catalog: EMBEDDED_DIO, name: 'Discrete_IO' },
      { slot: 2, catalog: EMBEDDED_AIO, name: 'AI_AO_Module' },
    ]);
  });

  it("AOIs: DT1 keeps the archive's one description, FirstOrder and MultiCapa have none", () => {
    const aois = bytronicsMc1Project().addOnInstructions!;
    expect(aois.map((a) => [a.name, a.description])).toEqual([
      ['DT1', DT1_DESCRIPTION],
      ['FirstOrder', undefined],
      ['MultiCapa', undefined],
    ]);
    expect(DT1_DESCRIPTION).toBe('NEED TO RUN IN A PERIODIC TASK OR CONTINUOUS TASK EXECUTING AROUND 100ms');
  });

  it('AOI parameters: CO_RAW and PV_RAW carry the same Required / Visible flags (archive flag bytes 0x64 / 0x68)', () => {
    for (const a of bytronicsMc1Project().addOnInstructions!) {
      expect(a.parameters.map((x) => [x.name, x.usage, !!x.required, !!x.visible]), a.name).toEqual([
        ['EnableIn', 'Input', false, false],
        ['EnableOut', 'Output', false, false],
        ['CO_RAW', 'Input', true, true],
        ['PV_RAW', 'Output', true, true],
      ]);
    }
  });
});

describe('BytronicsMc_1 replica: verify and download', () => {
  it('verifies with no errors and no warnings, and downloads', () => {
    const c = new Controller();
    const v = c.verify(bytronicsMc1Project());
    expect(v.errors).toEqual([]);
    expect(v.warnings).toEqual([]);
    expect(c.download(bytronicsMc1Project()).ok).toBe(true);
    expect(c.project!.programs[0].routines[0]).toMatchObject({ type: 'RLL', rungs: BYTRONICS_MC1_RUNGS.map((text) => ({ text })) });
    expect(c.ladderState('MainProgram', 'MainRoutine')!.rungs).toHaveLength(15);
  });

  it('presets after download', () => {
    const c = downloaded();
    expect(c.readNumber('Clear.PRE')).toBe(3000);
    expect(c.readNumber('Sort_Timer.PRE')).toBe(500);
    expect(c.readNumber('Delay.PRE')).toBe(2000);
    expect(c.readNumber('Dispensing.PRE')).toBe(500);
    expect(c.readNumber('Reject_timer.PRE')).toBe(100);
    expect(c.readNumber('Ring_Queue.PRE')).toBe(5);
    expect(c.readNumber('CNTRL.LEN')).toBe(10);
  });

  it('the I/O aliases resolve to the embedded discrete module', () => {
    const c = downloaded();
    for (const { tag, alias } of BYTRONICS_MC1_IO) {
      expect(alias).toMatch(/^Local:1:[IO]\.Data\.\d+$/);
      expect(c.readBool(tag)).toBe(c.readBool(alias));
    }
  });
});

describe('BytronicsMc_1 replica: running the original logic', () => {
  it('input 0 drives CHAIN_PEG_DETECT and the Clear timer', () => {
    const c = running();
    scan(c);
    expect(c.readBool('CHAIN_PEG_DETECT')).toBe(false);
    expect(c.readBool('Clear.TT')).toBe(false);
    c.io.setInput(1, IN.CHAIN_PEG_DETECT, true);
    scan(c);
    expect(c.readBool('CHAIN_PEG_DETECT')).toBe(true);
    expect(c.readBool('Local:1:I.Data.0')).toBe(true);
    expect(c.readBool('Clear.TT')).toBe(true);
    c.io.setInput(1, IN.CHAIN_PEG_DETECT, false);
    // Clear seals itself in through Clear.TT and runs to its 3 s preset
    c.advance(3000);
    expect(c.readBool('CHAIN_PEG_DETECT')).toBe(false);
    expect(c.readBool('Clear.DN')).toBe(true);
  });

  it('START / STOP seal in Running; BELT_CONVEYOR (Local:1:O.Data.4) follows it', () => {
    const c = running();
    // STOP is a normally closed push button: ON while not pressed
    c.io.setInput(1, IN.STOP, true);
    scan(c, 2);
    expect(c.readBool('Running')).toBe(false);
    expect(c.io.getOutput(1, OUT.BELT_CONVEYOR)).toBe(false);

    // pulse START
    c.io.setInput(1, IN.START, true);
    scan(c);
    c.io.setInput(1, IN.START, false);
    scan(c, 3);
    expect(c.readBool('Running')).toBe(true);
    expect(c.readBool('BELT_CONVEYOR')).toBe(true);
    expect(c.readBool('Local:1:O.Data.4')).toBe(true);
    expect((c.readNumber('Local:1:O.Data') >> 4) & 1).toBe(1);
    expect(c.io.getOutput(1, OUT.BELT_CONVEYOR)).toBe(true);
    expect(c.io.getOutput(1, OUT.CHAIN_CONVEYOR)).toBe(true);
    // inputs and outputs share slot 1 without crosstalk
    expect(c.io.getInput(1, OUT.BELT_CONVEYOR)).toBe(false);

    // press STOP (opens the NC contact)
    c.io.setInput(1, IN.STOP, false);
    scan(c);
    expect(c.readBool('Running')).toBe(false);
    expect(c.io.getOutput(1, OUT.BELT_CONVEYOR)).toBe(false);
    expect(c.io.getOutput(1, OUT.CHAIN_CONVEYOR)).toBe(false);
    // released again: stays stopped until START
    c.io.setInput(1, IN.STOP, true);
    scan(c, 2);
    expect(c.readBool('Running')).toBe(false);
  });

  it('runs for a while without faults', () => {
    const c = running();
    c.io.setInput(1, IN.STOP, true);
    c.io.setInput(1, IN.START, true);
    scan(c);
    c.io.setInput(1, IN.START, false);
    for (let t = 0; t < 200; t++) {
      c.io.setInput(1, IN.CHAIN_PEG_DETECT, t % 40 < 5);
      c.io.setInput(1, 1, t % 60 > 50); // SORT_AREA_DETECT
      c.io.setInput(1, 5, t % 70 > 65); // REJECT_AREA_DETECT
      c.advance(50);
    }
    expect(c.mode).toBe('RUN');
    expect(c.majorFault).toBeNull();
    expect(c.readBool('Running')).toBe(true);
  });
});

describe('BytronicsMc_1 replica: upload', () => {
  const stripValue = ({ value: _v, ...t }: TagDef) => t;
  const isZero = (v: unknown): boolean => (Array.isArray(v) ? v.every(isZero) : v === 0);

  function checkUpload(c: Controller) {
    const p = bytronicsMc1Project();
    const up = c.upload()!;
    expect(up.schema).toBe(p.schema);
    expect(up.version).toBe(p.version);
    expect(up.controller).toEqual(p.controller);
    expect(up.dataTypes).toEqual(p.dataTypes);
    expect(up.modules).toEqual(p.modules);
    expect(up.tasks).toEqual(p.tasks);
    expect(up.programs).toEqual(p.programs);
    expect(up.addOnInstructions).toEqual(p.addOnInstructions);
    expect(up.tags).toHaveLength(64);
    expect(up.tags!.map(stripValue)).toEqual(p.tags!.map(stripValue));
    return { p, up };
  }

  it('the upload equals the project: tags, rungs, modules, task and AOIs', () => {
    const { p, up } = checkUpload(downloaded());
    p.tags!.forEach((t, i) => {
      const v = up.tags![i].value;
      if (t.alias) expect(v).toBeUndefined();
      else if (t.value !== undefined) expect(v).toMatchObject(t.value as object);
      else expect(isZero(v), t.name).toBe(true);
    });
    expect(up.programs[0].routines[0]).toEqual({ name: 'MainRoutine', type: 'RLL', rungs: BYTRONICS_MC1_RUNGS.map((text) => ({ text })) });
    expect(up.addOnInstructions!.map((a) => a.name)).toEqual(['DT1', 'FirstOrder', 'MultiCapa']);
  });

  it('after running, only tag values differ', () => {
    const c = running();
    c.io.setInput(1, IN.STOP, true);
    c.io.setInput(1, IN.START, true);
    c.advance(100);
    const { up } = checkUpload(c);
    expect(up.tags!.find((t) => t.name === 'Running')!.value).toBe(1);
  });
});
