import { describe, it, expect } from 'vitest';
import { load, run, scans, bool, verifyErrors, type LadderSetup } from './helpers';
import {
  Controller,
  ladderProject,
  catalogEntry,
  defaultChannels,
  defaultOutputChannels,
  modulePoints,
  hasDigitalInputs,
  hasDigitalOutputs,
  hasAnalogInputs,
  hasAnalogOutputs,
  isComboModule,
  analogOutputFlagMember,
  type ModuleDef,
  type TagDef,
} from '../index';

const alias = (name: string, target: string): TagDef => ({ name, dataType: '', alias: target });

/** Compact controller rack: embedded discrete I/O in slot 1, embedded analog I/O in slot 2. */
const EMBEDDED: ModuleDef[] = [
  { slot: 1, catalog: 'LX-E16DIO', name: 'Discrete_IO' },
  {
    slot: 2,
    catalog: 'LX-E4AI2AO',
    name: 'AI_AO_Module',
    channels: [
      { range: '0-10V', lowEng: 0, highEng: 100, units: '%' },
      { range: '4-20mA', lowEng: 0, highEng: 250, units: 'kPa' },
    ],
    outputChannels: [
      { range: '0-10V', lowEng: 0, highEng: 50, units: 'Hz' },
      { range: '4-20mA', lowEng: 0, highEng: 100, units: '%' },
    ],
  },
];

const rack = (extra: Partial<LadderSetup> = {}): LadderSetup => ({ modules: EMBEDDED, rungs: ['NOP ;'], ...extra });

const memberNames = (c: Controller, type: string) => {
  const t = c.compiledProject!.db.types.get(type);
  if (!t || t.kind !== 'struct') throw new Error(`no struct ${type}`);
  return t.members.map((m) => `${m.name}:${m.dataType}`);
};

describe('embedded combination modules: catalog', () => {
  it('LX-E16DIO and LX-E4AI2AO entries', () => {
    expect(catalogEntry('LX-E16DIO')).toMatchObject({
      kind: 'DIO',
      description: 'Embedded 16 DC inputs / 16 DC outputs',
      size: 16,
      inputCount: 16,
      outputCount: 16,
      embedded: true,
    });
    expect(catalogEntry('lx-e4ai2ao')).toMatchObject({
      kind: 'AIO',
      description: 'Embedded 4 analog inputs / 2 analog outputs',
      size: 4,
      inputCount: 4,
      outputCount: 2,
      embedded: true,
    });
    expect(catalogEntry('LX-IQ16')).toMatchObject({ inputCount: 16, outputCount: 0 });
    expect(catalogEntry('LX-OF2')).toMatchObject({ inputCount: 0, outputCount: 2 });
  });

  it('kind helpers', () => {
    expect(['DI', 'DO', 'AI', 'AO', 'DIO', 'AIO'].map((k) => hasDigitalInputs(k as never))).toEqual([true, false, false, false, true, false]);
    expect(['DI', 'DO', 'AI', 'AO', 'DIO', 'AIO'].map((k) => hasDigitalOutputs(k as never))).toEqual([false, true, false, false, true, false]);
    expect(['DI', 'DO', 'AI', 'AO', 'DIO', 'AIO'].map((k) => hasAnalogInputs(k as never))).toEqual([false, false, true, false, false, true]);
    expect(['DI', 'DO', 'AI', 'AO', 'DIO', 'AIO'].map((k) => hasAnalogOutputs(k as never))).toEqual([false, false, false, true, false, true]);
    expect(isComboModule('DIO') && isComboModule('AIO') && !isComboModule('AO')).toBe(true);
    expect(analogOutputFlagMember('AO', 1, 'Overrange')).toBe('Ch1Overrange');
    expect(analogOutputFlagMember('AIO', 1, 'Overrange')).toBe('OutCh1Overrange');
  });

  it('default channel configurations', () => {
    expect(defaultChannels(catalogEntry('LX-E16DIO')!)).toEqual([]);
    expect(defaultOutputChannels(catalogEntry('LX-E16DIO')!)).toEqual([]);
    expect(defaultChannels(catalogEntry('LX-E4AI2AO')!)).toHaveLength(4);
    expect(defaultOutputChannels(catalogEntry('LX-E4AI2AO')!)).toEqual([
      { range: '0-10V', lowEng: 0, highEng: 10 },
      { range: '0-10V', lowEng: 0, highEng: 10 },
    ]);
    // plain modules keep their behaviour
    expect(defaultChannels(catalogEntry('LX-OF2')!)).toHaveLength(2);
    expect(defaultOutputChannels(catalogEntry('LX-OF2')!)).toHaveLength(2);
    expect(defaultOutputChannels(catalogEntry('LX-IF4')!)).toEqual([]);
  });

  it('modulePoints lists inputs then outputs with their tag paths', () => {
    const dio = modulePoints(1, 'LX-E16DIO');
    expect(dio).toHaveLength(32);
    expect(dio[0]).toEqual({ dir: 'in', signal: 'digital', index: 0, path: 'Local:1:I.Data.0' });
    expect(dio[15].path).toBe('Local:1:I.Data.15');
    expect(dio[16]).toEqual({ dir: 'out', signal: 'digital', index: 0, path: 'Local:1:O.Data.0' });
    expect(modulePoints(2, 'LX-E4AI2AO').map((p) => p.path)).toEqual([
      'Local:2:I.Ch0Data',
      'Local:2:I.Ch1Data',
      'Local:2:I.Ch2Data',
      'Local:2:I.Ch3Data',
      'Local:2:O.Ch0Data',
      'Local:2:O.Ch1Data',
    ]);
    expect(modulePoints(6, 'LX-OF2').map((p) => `${p.dir}:${p.path}`)).toEqual(['out:Local:6:O.Ch0Data', 'out:Local:6:O.Ch1Data']);
    expect(modulePoints(3, 'LX-NOPE')).toEqual([]);
  });
});

describe('embedded combination modules: tags', () => {
  it('LX-E16DIO creates Local:s:I (LX-IQ16 layout) and Local:s:O (LX-OB16 layout), no configuration tag', () => {
    const c = load({ modules: [...EMBEDDED, { slot: 3, catalog: 'LX-IQ16' }, { slot: 4, catalog: 'LX-OB16' }], rungs: ['NOP ;'] });
    expect(c.read('Local:1:I')).toEqual({ Fault: 0, Data: 0 });
    expect(c.read('Local:1:O')).toEqual({ Data: 0 });
    expect(memberNames(c, 'LX:E16DIO:I:0')).toEqual(memberNames(c, 'LX:IQ16:I:0'));
    expect(memberNames(c, 'LX:E16DIO:O:0')).toEqual(memberNames(c, 'LX:OB16:O:0'));
    expect(() => c.read('Local:1:C')).toThrow(/Undefined tag/);
    const db = c.compiledProject!.db;
    expect(db.controller.own('Local:1:I')!.module).toEqual({ slot: 1, connection: 'I', catalog: 'LX-E16DIO' });
    expect(db.controller.own('Local:1:O')!.module).toEqual({ slot: 1, connection: 'O', catalog: 'LX-E16DIO' });
  });

  it('LX-E4AI2AO creates Local:s:I (LX-IF4 members for 4 channels + output clamp flags) and Local:s:O (LX-OF2 members)', () => {
    const c = load({ modules: [...EMBEDDED, { slot: 5, catalog: 'LX-IF4' }, { slot: 6, catalog: 'LX-OF2' }], rungs: ['NOP ;'] });
    expect(memberNames(c, 'LX:E4AI2AO:I:0').slice(0, memberNames(c, 'LX:IF4:I:0').length)).toEqual(memberNames(c, 'LX:IF4:I:0'));
    expect(memberNames(c, 'LX:E4AI2AO:I:0').slice(memberNames(c, 'LX:IF4:I:0').length)).toEqual([
      'OutCh0Underrange:BOOL',
      'OutCh0Overrange:BOOL',
      'OutCh1Underrange:BOOL',
      'OutCh1Overrange:BOOL',
    ]);
    expect(memberNames(c, 'LX:E4AI2AO:O:0')).toEqual(memberNames(c, 'LX:OF2:O:0'));
    expect(c.read('Local:2:O')).toEqual({ Ch0Data: 0, Ch1Data: 0 });
    expect(c.read('Local:2:I')).toMatchObject({ Fault: 0, Ch0Data: 0, Ch3Data: 0, Ch1Underrange: 1, OutCh1Overrange: 0 });
  });

  it('logic and aliases address both connections of one slot', () => {
    const msgs = verifyErrors(
      rack({
        tags: [alias('Start', 'Local:1:I.Data.6'), alias('Belt', 'Local:1:O.Data.4'), alias('Level', 'Local:2:I.Ch1Data'), alias('Speed', 'Local:2:O.Ch0Data')],
        rungs: ['XIC Start OTE Belt ;', 'MOV Level Speed ;', 'XIC Local:1:I.Data.15 OTE Local:1:O.Data.15 ;'],
      }),
    );
    expect(msgs).toEqual([]);
    expect(verifyErrors(rack({ rungs: ['XIC Local:1:I.Data.0 OTE Local:1:C.Data.0 ;'] })).map((e) => e.message).join('\n')).toMatch(/Undefined tag 'Local:1:C'/);
  });
});

describe('embedded discrete I/O (LX-E16DIO, slot 1)', () => {
  const setup = () => rack({ tags: [alias('Start', 'Local:1:I.Data.6'), alias('Belt', 'Local:1:O.Data.4'), bool('Seen')], rungs: ['XIC Start OTE Belt ;', 'XIC Local:1:I.Data.0 OTE Seen ;'] });

  it('inputs and outputs live on the same slot', () => {
    const c = run(setup());
    scans(c);
    expect(c.io.getOutput(1, 4)).toBe(false);
    c.io.setInput(1, 6, true);
    expect(c.io.getInput(1, 6)).toBe(true);
    scans(c);
    expect(c.readNumber('Local:1:I.Data')).toBe(1 << 6);
    expect(c.readBool('Belt')).toBe(true);
    expect(c.readNumber('Local:1:O.Data')).toBe(1 << 4);
    expect(c.io.getOutput(1, 4)).toBe(true);
    expect(c.io.getOutputWord(1)).toBe(1 << 4);
    // inputs do not show on the output side and vice versa
    expect(c.io.getOutput(1, 6)).toBe(false);
    expect(c.io.getInput(1, 4)).toBe(false);
    c.io.setInput(1, 0, true);
    scans(c);
    expect(c.readBool('Seen')).toBe(true);
    c.io.setInput(1, 6, false);
    scans(c);
    expect(c.io.getOutput(1, 4)).toBe(false);
  });

  it('16 points each way; out-of-range points are ignored', () => {
    const c = run(rack());
    c.io.setInput(1, 15, true);
    c.io.setInput(1, 16, true);
    expect(c.io.getInput(1, 16)).toBe(false);
    c.io.setInputWord(1, 0x7fffffff);
    scans(c);
    expect(c.readNumber('Local:1:I.Data')).toBe(0xffff);
    c.write('Local:1:O.Data', 0x1ffff);
    scans(c);
    expect(c.io.getOutputWord(1)).toBe(0xffff);
    expect(c.io.getOutput(1, 16)).toBe(false);
  });

  it('outputs drop outside Run; the input image keeps updating', () => {
    const c = run(rack());
    c.write('Local:1:O.Data', 0xa5);
    scans(c);
    expect(c.io.getOutputWord(1)).toBe(0xa5);
    expect(c.setMode('PROGRAM')).toBeNull();
    expect(c.io.getOutputWord(1)).toBe(0);
    c.io.setInput(1, 2, true);
    c.advance(10);
    expect(c.readBool('Local:1:I.Data.2')).toBe(true);
    expect(c.readNumber('Local:1:O.Data')).toBe(0xa5);
  });

  it('field state is kept across a re-download', () => {
    const c = load(rack());
    c.io.setInput(1, 9, true);
    expect(c.download(ladderProject(rack())).ok).toBe(true);
    expect(c.io.getInput(1, 9)).toBe(true);
    expect(c.readBool('Local:1:I.Data.9')).toBe(true);
  });

  it('forces both ways on one slot', () => {
    const c = run(setup());
    expect(c.io.addForce('Local:1:I.Data.0', 1)).toBeNull();
    expect(c.io.addForce('Belt', 1)).toBeNull();
    expect(c.io.listForces()).toEqual([
      { path: 'Local:1:I.Data.0', value: 1 },
      { path: 'Local:1:O.Data.4', value: 1 },
    ]);
    scans(c);
    expect(c.readBool('Seen')).toBe(false);
    expect(c.io.getOutput(1, 4)).toBe(false);
    c.io.forcesEnabled = true;
    expect(c.io.forcesActive).toBe(true);
    scans(c);
    expect(c.readBool('Local:1:I.Data.0')).toBe(true);
    expect(c.readBool('Seen')).toBe(true);
    expect(c.io.getInput(1, 0)).toBe(false);
    expect(c.io.getOutput(1, 4)).toBe(true);
    // force OFF an input that the field drives ON
    c.io.setInput(1, 6, true);
    c.io.addForce('Start', 0);
    scans(c);
    expect(c.readBool('Start')).toBe(false);
    // an output force stays on the field in Program mode
    expect(c.setMode('PROGRAM')).toBeNull();
    expect(c.io.getOutputWord(1)).toBe(1 << 4);
    c.io.forcesEnabled = false;
    c.advance(10);
    expect(c.io.getOutputWord(1)).toBe(0);
  });
});

describe('embedded analog I/O (LX-E4AI2AO, slot 2)', () => {
  it('channelConfig / inputChannelConfig read the input config, outputChannelConfig the outputs', () => {
    const c = load(rack());
    expect(c.io.channelConfig(2, 0)).toEqual({ range: '0-10V', lowEng: 0, highEng: 100, units: '%' });
    expect(c.io.inputChannelConfig(2, 1)).toEqual({ range: '4-20mA', lowEng: 0, highEng: 250, units: 'kPa' });
    // unconfigured input channels default to 0-10 V = 0..10
    expect(c.io.channelConfig(2, 3)).toEqual({ range: '0-10V', lowEng: 0, highEng: 10 });
    expect(c.io.channelConfig(2, 4)).toBeUndefined();
    expect(c.io.outputChannelConfig(2, 0)).toEqual({ range: '0-10V', lowEng: 0, highEng: 50, units: 'Hz' });
    expect(c.io.outputChannelConfig(2, 1)).toEqual({ range: '4-20mA', lowEng: 0, highEng: 100, units: '%' });
    expect(c.io.outputChannelConfig(2, 2)).toBeUndefined();
    // digital slot has no analog configuration
    expect(c.io.channelConfig(1, 0)).toBeUndefined();
    expect(c.io.outputChannelConfig(1, 0)).toBeUndefined();
  });

  it('unconfigured outputs default to 0-10 V = 0..10', () => {
    const c = load({ modules: [{ slot: 2, catalog: 'LX-E4AI2AO' }], rungs: ['NOP ;'] });
    expect(c.io.outputChannelConfig(2, 1)).toEqual({ range: '0-10V', lowEng: 0, highEng: 10 });
    expect(c.io.slot(2)).toMatchObject({ analogIn: [0, 0, 0, 0], analogOut: [0, 0] });
  });

  it('plain LX-OF2: outputChannelConfig returns what channelConfig returns', () => {
    const c = load({ modules: [{ slot: 6, catalog: 'LX-OF2', channels: [{ range: '4-20mA', lowEng: 0, highEng: 50, units: 'Hz' }] }], rungs: ['NOP ;'] });
    for (const ch of [0, 1]) expect(c.io.outputChannelConfig(6, ch)).toEqual(c.io.channelConfig(6, ch));
    expect(c.io.outputChannelConfig(6, 0)).toMatchObject({ range: '4-20mA', highEng: 50 });
    expect(c.io.inputChannelConfig(6, 0)).toBeUndefined();
  });

  it('analog inputs scale with channels', () => {
    const c = run(rack());
    c.io.setAnalogInput(2, 0, 2.5);
    c.io.setAnalogInputEng(2, 1, 125);
    c.io.setAnalogInput(2, 3, 7.5);
    scans(c);
    expect(c.io.slot(2)!.analogIn[1]).toBeCloseTo(12, 6);
    expect(c.readNumber('Local:2:I.Ch0Data')).toBeCloseTo(25, 4);
    expect(c.readNumber('Local:2:I.Ch1Data')).toBeCloseTo(125, 3);
    expect(c.readNumber('Local:2:I.Ch3Data')).toBeCloseTo(7.5, 5);
    expect(c.readBool('Local:2:I.Ch1Underrange')).toBe(false);
    c.io.setAnalogInput(2, 1, 0); // open 4-20 mA loop
    c.io.setAnalogInput(2, 0, 11);
    scans(c);
    expect(c.readBool('Local:2:I.Ch1Underrange')).toBe(true);
    expect(c.readBool('Local:2:I.Ch0Overrange')).toBe(true);
    expect(c.readNumber('Local:2:I.Ch0Data')).toBe(100);
    // channel 4 does not exist
    c.io.setAnalogInputEng(2, 4, 1);
    expect(c.io.slot(2)!.analogIn).toHaveLength(4);
  });

  it('analog outputs scale with outputChannels, clamp and report on the input tag', () => {
    const c = run(rack());
    c.write('Local:2:O.Ch0Data', 25);
    c.write('Local:2:O.Ch1Data', 50);
    scans(c);
    expect(c.io.getAnalogOutput(2, 0)).toBeCloseTo(5, 5);
    expect(c.io.getAnalogOutput(2, 1)).toBeCloseTo(12, 5);
    expect(c.io.getAnalogOutputEng(2, 0)).toBeCloseTo(25, 4);
    expect(c.io.getAnalogOutputEng(2, 1)).toBeCloseTo(50, 4);
    c.write('Local:2:O.Ch0Data', 80);
    c.write('Local:2:O.Ch1Data', -5);
    scans(c);
    expect(c.io.getAnalogOutput(2, 0)).toBe(10);
    expect(c.io.getAnalogOutput(2, 1)).toBe(4);
    expect(c.readBool('Local:2:I.OutCh0Overrange')).toBe(true);
    expect(c.readBool('Local:2:I.OutCh1Underrange')).toBe(true);
    // the input channel flags are not touched by the outputs
    expect(c.readBool('Local:2:I.Ch0Overrange')).toBe(false);
    c.write('Local:2:O.Ch0Data', 10);
    c.write('Local:2:O.Ch1Data', 10);
    scans(c);
    expect(c.readBool('Local:2:I.OutCh0Overrange')).toBe(false);
    expect(c.readBool('Local:2:I.OutCh1Underrange')).toBe(false);
    // outside Run: low end of each output range
    expect(c.setMode('PROGRAM')).toBeNull();
    expect(c.io.getAnalogOutput(2, 0)).toBe(0);
    expect(c.io.getAnalogOutput(2, 1)).toBe(4);
  });

  it('logic moves an input to an output on the same slot', () => {
    const c = run(rack({ rungs: ['CPT Local:2:O.Ch0Data Local:2:I.Ch0Data/2 ;'] }));
    c.io.setAnalogInputEng(2, 0, 60);
    scans(c);
    expect(c.readNumber('Local:2:O.Ch0Data')).toBeCloseTo(30, 4);
    expect(c.io.getAnalogOutputEng(2, 0)).toBeCloseTo(30, 4);
  });

  it('analog forces both ways', () => {
    const c = run(rack());
    c.io.forcesEnabled = true;
    expect(c.io.addForce('Local:2:I.Ch1Data', 200)).toBeNull();
    expect(c.io.addForce('Local:2:O.Ch1Data', 25)).toBeNull();
    c.write('Local:2:O.Ch1Data', 90);
    scans(c);
    expect(c.readNumber('Local:2:I.Ch1Data')).toBe(200);
    expect(c.io.getAnalogOutput(2, 1)).toBeCloseTo(8, 5);
    // output force also applies outside Run
    expect(c.setMode('PROGRAM')).toBeNull();
    expect(c.io.getAnalogOutput(2, 1)).toBeCloseTo(8, 5);
    expect(c.io.getAnalogOutput(2, 0)).toBe(0);
  });
});

describe('embedded module configuration errors', () => {
  const errs = (modules: ModuleDef[]) =>
    verifyErrors({ modules, rungs: ['NOP ;'] })
      .map((e) => e.message)
      .join('\n');
  const ch = (n: number) => Array.from({ length: n }, () => ({ range: '0-10V' as const, lowEng: 0, highEng: 10 }));

  it('channel counts per direction', () => {
    expect(errs([{ slot: 2, catalog: 'LX-E4AI2AO', channels: ch(4), outputChannels: ch(2) }])).toBe('');
    expect(errs([{ slot: 2, catalog: 'LX-E4AI2AO', channels: ch(5) }])).toMatch(/LX-E4AI2AO has only 4 analog input channels/);
    expect(errs([{ slot: 2, catalog: 'LX-E4AI2AO', outputChannels: ch(3) }])).toMatch(/LX-E4AI2AO has only 2 analog output channels/);
  });

  it('bad output channel configuration', () => {
    expect(errs([{ slot: 2, catalog: 'LX-E4AI2AO', outputChannels: [{ range: '0-24V' as never, lowEng: 0, highEng: 1 }] }])).toMatch(/Output channel 0: unknown range '0-24V'/);
    expect(errs([{ slot: 2, catalog: 'LX-E4AI2AO', outputChannels: [ch(1)[0], { range: '0-10V', lowEng: 3, highEng: 3 }] }])).toMatch(
      /Output channel 1: low and high engineering values must be different/,
    );
    expect(errs([{ slot: 2, catalog: 'LX-E4AI2AO', channels: [{ range: '0-10V', lowEng: 3, highEng: 3 }] }])).toMatch(/Input channel 0: low and high/);
  });

  it('outputChannels only belongs to combination analog modules', () => {
    expect(errs([{ slot: 6, catalog: 'LX-OF2', outputChannels: ch(1) }])).toMatch(/configure the output channels in 'channels'/);
    expect(errs([{ slot: 1, catalog: 'LX-E16DIO', outputChannels: ch(1) }])).toMatch(/LX-E16DIO has no analog outputs/);
  });

  it('slot rules apply to embedded modules too', () => {
    expect(
      errs([
        { slot: 1, catalog: 'LX-E16DIO' },
        { slot: 1, catalog: 'LX-E4AI2AO' },
      ]),
    ).toMatch(/Slot 1 is used by more than one module/);
  });
});

describe('embedded modules: download / upload', () => {
  it('upload gives back the modules unchanged', () => {
    const p = ladderProject(rack({ tags: [alias('Start', 'Local:1:I.Data.6'), alias('Speed', 'Local:2:O.Ch0Data')] }));
    const c = new Controller();
    expect(c.download(p).ok).toBe(true);
    const up = c.upload()!;
    expect(up.modules).toEqual(EMBEDDED);
    expect(up.tags).toEqual(p.tags);
    // the uploaded project downloads again with the same configuration
    const c2 = new Controller();
    expect(c2.download(up).ok).toBe(true);
    expect(c2.io.outputChannelConfig(2, 1)).toEqual(EMBEDDED[1].outputChannels![1]);
  });
});
