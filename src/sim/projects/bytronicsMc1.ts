/**
 * BytronicsMc_1 - the trainee's original sorting / assembly project for the
 * Bytronic Industrial Control Trainer, rebuilt one-to-one from the uploaded
 * project archive (controller "Template", saved 2025-06-26).
 *
 * Everything here was read from the archive, nothing was invented:
 *  - Controller "Template": compact controller with embedded I/O.
 *    Local:1 "Discrete_IO" = 16 DC inputs / 16 DC outputs, Local:2 "AI_AO_Module"
 *    = 4 analog inputs / 2 analog outputs.
 *  - MainTask (continuous, watchdog 500 ms) -> MainProgram -> MainRoutine, 15 rungs
 *    in the original order. The archive stores timer / counter / FIFO presets as
 *    tag data ("?" in the rung); they are written out here as the values the
 *    ladder editor shows (e.g. TON(Clear,3000,0)). The archive stores some
 *    instructions under internal mnemonics; they are written with the names the
 *    ladder editor displays: MOVE -> MOV, LE -> LEQ, GE -> GEQ, NE -> NEQ, EQ -> EQU.
 *  - All 64 controller tags with their stored values (template tags AI0..AO1,
 *    DI0..DI15, DO0..DO15 included). No rung comments or tag descriptions exist in
 *    the original, and the two modules have no descriptions.
 *  - Three Add-On Instructions carried over from the template the project was
 *    started from (function block process models; not called by MainRoutine).
 *    The only user description in the archive (Comments.Dat) is DT1's; FirstOrder
 *    and MultiCapa have none. CO_RAW and PV_RAW carry the same Required / Visible
 *    flags in all three.
 *
 * The scratch extraction (offsets, record ids, raw rung text) is documented in
 * docs/bytronicsMc1-import.md.
 */
import type { ProjectDef, TagDef } from '../../plc';

/** Embedded I/O catalog numbers used by the replica rack (see src/plc/engine/io.ts). */
export const EMBEDDED_DIO = 'LX-E16DIO';
export const EMBEDDED_AIO = 'LX-E4AI2AO';
export const COMPACT_EMBEDDED_CONTROLLER = 'LX-C24E Compact Controller';

/** Original rung text, routine order 0..14 (presets substituted for "?"). */
export const BYTRONICS_MC1_RUNGS: readonly string[] = [
  'XIC(S:FS)RES(Ring_Queue);',
  '[XIC(START) ,XIC(Running) ]XIC(STOP)OTE(Running);',
  'XIC(Running)OTE(BELT_CONVEYOR)OTE(CHAIN_CONVEYOR);',
  '[XIC(SORT_AREA_DETECT) XIO(Clear.TT) LEQ(Ring_Queue.ACC,5) ,XIC(SORTING_SOLENOID) ]XIO(Sort_Timer.DN)[OTE(SORTING_SOLENOID) ,TON(Sort_Timer,500,0) ];',
  '[XIC(CHAIN_PEG_DETECT) ,XIC(Clear.TT) ]XIO(Clear.DN)TON(Clear,3000,0);',
  'XIC(SORTING_SOLENOID)CTU(Ring_Queue,5,0);',
  '[XIC(Clear.DN) ,XIC(Delay.EN) ]XIO(ASSEMBLY_HOPPER_FULL)GEQ(Ring_Queue.ACC,0)XIO(RING_DISPENSING_SOLENOID)TON(Delay,2000,0);',
  '[XIC(Delay.DN) ,XIC(RING_DISPENSING_SOLENOID) ]XIO(Dispensing.DN)NEQ(Ring_Queue.ACC,0)[OTE(RING_DISPENSING_SOLENOID) ,TON(Dispensing,500,0) ];',
  'XIC(Dispensing.DN)CTD(Ring_Queue,5,0);',
  'XIO(RING_ASSEMBLED)OTL(Assembled);',
  'XIO(ASSEMBLY_DETECT)XIC(Assembled)MOV(1,IN_VALUE);',
  'XIO(ASSEMBLY_DETECT)[FFL(IN_VALUE,Array[0],CNTRL,10,0) ,XIO(Assembled) MOV(0,IN_VALUE) ,OTU(Assembled) ];',
  'XIC(REJECT_AREA_DETECT)FFU(Array[0],OUT_VALUE,CNTRL,10,0);',
  '[XIC(REJECT_AREA_DETECT) ,XIC(REJECT_SOLENOID) ]EQU(OUT_VALUE,0)XIO(Reject_timer.DN)[OTE(REJECT_SOLENOID) ,TON(Reject_timer,100,0) ];',
  'XIC(Reject_timer.DN)MOV(1,OUT_VALUE);',
];

/** Field I/O aliases exactly as in the original (embedded discrete I/O, slot 1). */
export const BYTRONICS_MC1_IO: readonly { tag: string; alias: string }[] = [
  { tag: 'CHAIN_PEG_DETECT', alias: 'Local:1:I.Data.0' },
  { tag: 'SORT_AREA_DETECT', alias: 'Local:1:I.Data.1' },
  { tag: 'ASSEMBLY_HOPPER_FULL', alias: 'Local:1:I.Data.2' },
  { tag: 'RING_ASSEMBLED', alias: 'Local:1:I.Data.3' },
  { tag: 'ASSEMBLY_DETECT', alias: 'Local:1:I.Data.4' },
  { tag: 'REJECT_AREA_DETECT', alias: 'Local:1:I.Data.5' },
  { tag: 'START', alias: 'Local:1:I.Data.6' },
  { tag: 'STOP', alias: 'Local:1:I.Data.7' },
  { tag: 'BELT_PEG_DETECT', alias: 'Local:1:I.Data.8' },
  { tag: 'CHAIN_CONVEYOR', alias: 'Local:1:O.Data.0' },
  { tag: 'SORTING_SOLENOID', alias: 'Local:1:O.Data.1' },
  { tag: 'RING_DISPENSING_SOLENOID', alias: 'Local:1:O.Data.2' },
  { tag: 'REJECT_SOLENOID', alias: 'Local:1:O.Data.3' },
  { tag: 'BELT_CONVEYOR', alias: 'Local:1:O.Data.4' },
];

function controllerTags(): TagDef[] {
  const alias = new Map(BYTRONICS_MC1_IO.map((p) => [p.tag, p.alias]));
  const io = (name: string): TagDef => ({ name, dataType: 'BOOL', alias: alias.get(name) });
  const bool = (name: string): TagDef => ({ name, dataType: 'BOOL' });
  const int = (name: string): TagDef => ({ name, dataType: 'INT' });
  const tags: TagDef[] = [
    int('AI0'),
    int('AI1'),
    int('AO0'),
    int('AO1'),
    { name: 'Array', dataType: 'DINT', dims: [10] },
    bool('Assembled'),
    io('ASSEMBLY_DETECT'),
    io('ASSEMBLY_HOPPER_FULL'),
    bool('Bad'),
    io('BELT_CONVEYOR'),
    io('BELT_PEG_DETECT'),
    io('CHAIN_CONVEYOR'),
    io('CHAIN_PEG_DETECT'),
    { name: 'Clear', dataType: 'TIMER', value: { PRE: 3000, ACC: 0 } },
    { name: 'CNTRL', dataType: 'CONTROL', value: { LEN: 10, POS: 0 } },
    { name: 'Delay', dataType: 'TIMER', value: { PRE: 2000, ACC: 0 } },
  ];
  for (let i = 0; i < 16; i++) tags.push(bool(`DI${i}`));
  tags.push({ name: 'Dispensing', dataType: 'TIMER', value: { PRE: 500, ACC: 0 } });
  for (let i = 0; i < 16; i++) tags.push(bool(`DO${i}`));
  tags.push(
    { name: 'IN_VALUE', dataType: 'DINT' },
    { name: 'OUT_VALUE', dataType: 'DINT' },
    io('REJECT_AREA_DETECT'),
    io('REJECT_SOLENOID'),
    { name: 'Reject_timer', dataType: 'TIMER', value: { PRE: 100, ACC: 0 } },
    io('RING_ASSEMBLED'),
    io('RING_DISPENSING_SOLENOID'),
    { name: 'Ring_Queue', dataType: 'COUNTER', value: { PRE: 5, ACC: 0 } },
    bool('Running'),
    bool('Sorting'),
    io('SORTING_SOLENOID'),
    io('SORT_AREA_DETECT'),
    { name: 'Sort_Timer', dataType: 'TIMER', value: { PRE: 500, ACC: 0 } },
    io('START'),
    io('STOP'),
  );
  return tags;
}

/** DT1's description, the one user description in the archive's Comments.Dat. */
export const DT1_DESCRIPTION = 'NEED TO RUN IN A PERIODIC TASK OR CONTINUOUS TASK EXECUTING AROUND 100ms';

const AOI_PARAMS = [
  { name: 'EnableIn', dataType: 'BOOL', usage: 'Input' as const, description: 'Enable Input - System Defined Parameter' },
  { name: 'EnableOut', dataType: 'BOOL', usage: 'Output' as const, description: 'Enable Output - System Defined Parameter' },
  { name: 'CO_RAW', dataType: 'INT', usage: 'Input' as const, required: true, visible: true },
  { name: 'PV_RAW', dataType: 'INT', usage: 'Output' as const, required: true, visible: true },
];

/** The complete original project. */
export function bytronicsMc1Project(): ProjectDef {
  return {
    schema: 'logixsim.project',
    version: 1,
    controller: { name: 'Template', catalog: COMPACT_EMBEDDED_CONTROLLER, scanPeriodMs: 10 },
    dataTypes: [],
    modules: [
      { slot: 1, catalog: EMBEDDED_DIO, name: 'Discrete_IO' },
      { slot: 2, catalog: EMBEDDED_AIO, name: 'AI_AO_Module' },
    ],
    tags: controllerTags(),
    tasks: [{ name: 'MainTask', type: 'CONTINUOUS', watchdogMs: 500, programs: ['MainProgram'] }],
    programs: [
      {
        name: 'MainProgram',
        mainRoutine: 'MainRoutine',
        tags: [],
        routines: [{ name: 'MainRoutine', type: 'RLL', rungs: BYTRONICS_MC1_RUNGS.map((text) => ({ text })) }],
      },
    ],
    addOnInstructions: [
      {
        name: 'DT1',
        description: DT1_DESCRIPTION,
        parameters: AOI_PARAMS.map((p) => ({ ...p })),
        localTags: [
          { name: 'DT_Array', dataType: 'REAL', dims: [1000] },
          { name: 'DEDT_01', dataType: 'DEADTIME' },
          { name: 'SCL_01', dataType: 'SCALE' },
          { name: 'SCL_02', dataType: 'SCALE' },
        ],
        routines: [
          {
            name: 'Logic',
            type: 'FBD',
            blocks: ['SCL_01: SCL  In = CO_RAW', 'DEDT_01: DEDT  In = SCL_01.Out, Storage = DT_Array', 'SCL_02: SCL  In = DEDT_01.Out', 'PV_RAW = SCL_02.Out'],
          },
        ],
      },
      {
        name: 'FirstOrder',
        parameters: AOI_PARAMS.map((p) => ({ ...p })),
        localTags: [
          { name: 'LDLG_01', dataType: 'LEAD_LAG' },
          { name: 'SCL_01', dataType: 'SCALE' },
          { name: 'SCL_02', dataType: 'SCALE' },
        ],
        routines: [
          {
            name: 'Logic',
            type: 'FBD',
            blocks: ['SCL_01: SCL  In = CO_RAW', 'LDLG_01: LDLG  In = SCL_01.Out', 'SCL_02: SCL  In = LDLG_01.Out', 'PV_RAW = SCL_02.Out'],
          },
        ],
      },
      {
        name: 'MultiCapa',
        parameters: AOI_PARAMS.map((p) => ({ ...p })),
        localTags: [
          { name: 'LDLG_01', dataType: 'LEAD_LAG' },
          { name: 'LDLG_02', dataType: 'LEAD_LAG' },
          { name: 'LDLG_03', dataType: 'LEAD_LAG' },
          { name: 'SCL_01', dataType: 'SCALE' },
          { name: 'SCL_02', dataType: 'SCALE' },
        ],
        routines: [
          {
            name: 'Logic',
            type: 'FBD',
            blocks: [
              'SCL_01: SCL  In = CO_RAW',
              'LDLG_01: LDLG  In = SCL_01.Out',
              'LDLG_02: LDLG  In = LDLG_01.Out',
              'LDLG_03: LDLG  In = LDLG_02.Out',
              'SCL_02: SCL  In = LDLG_03.Out',
              'PV_RAW = SCL_02.Out',
            ],
          },
        ],
      },
    ],
  };
}
