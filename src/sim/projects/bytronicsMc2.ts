/**
 * BytronicsMc_2: the trainee's BytronicsMc_1 with its weak spots fixed. The
 * original (BytronicsMc_1) stays untouched as its own built-in save.
 *
 *  1. Stop / E-stop jam: the peg hold-off (Clear) is now a retentive timer that
 *     only times while the line runs, held by a Peg_Window latch, so a stop no
 *     longer lets the sort fire on a peg.
 *  2. E-stop: E_STOP (Local:1:I.Data.12, N/C) drops Running, so the line needs
 *     Start after a release. Sort, dispense and reject only fire while E_STOP is
 *     healthy, so nothing is counted or tracked as done while the actuators have
 *     no power (the reject waits and fires once power is back).
 *  3. Stale reject tracking after parts are removed by hand (Reset machine):
 *     Track_Watch times belt running since the last part entered the tracking
 *     zone; after 10 s (the zone transit is 9 s) any FIFO entries left are stale
 *     and CNTRL is reset.
 *  4. Ring count after a download: at power-up the chute content is unknown, so
 *     the count starts at 6 (full, the safe side). A ring only counts down when the
 *     hopper sensor sees it arrive; a dispense that delivers nothing proves the
 *     chute empty and resets the count.
 */
import type { ProjectDef, RLLRoutineDef, TagDef } from '../../plc';
import { bytronicsMc1Project } from './bytronicsMc1';

export const BYTRONICS_MC2_RUNGS: string[] = [
  'XIC(S:FS)MOV(6,Ring_Queue.ACC);',
  '[XIC(START) ,XIC(Running) ]XIC(STOP)XIC(E_STOP)OTE(Running);',
  'XIC(Running)OTE(BELT_CONVEYOR)OTE(CHAIN_CONVEYOR);',
  '[XIC(SORT_AREA_DETECT) XIO(Peg_Window) LEQ(Ring_Queue.ACC,5) ,XIC(SORTING_SOLENOID) ]XIC(E_STOP)XIO(Sort_Timer.DN)[OTE(SORTING_SOLENOID) ,TON(Sort_Timer,500,0) ];',
  'XIC(CHAIN_PEG_DETECT)OTL(Peg_Window);',
  'XIC(Peg_Window)XIC(Running)RTO(Clear,3000,0);',
  'XIC(SORTING_SOLENOID)CTU(Ring_Queue,5,0);',
  '[XIC(Clear.DN) ,XIC(Delay.EN) ]XIO(ASSEMBLY_HOPPER_FULL)GEQ(Ring_Queue.ACC,0)XIO(RING_DISPENSING_SOLENOID)TON(Delay,2000,0);',
  'XIC(Clear.DN)[OTU(Peg_Window) ,RES(Clear) ];',
  '[XIC(Delay.DN) ,XIC(RING_DISPENSING_SOLENOID) ]XIC(E_STOP)XIO(Dispensing.DN)NEQ(Ring_Queue.ACC,0)[OTE(RING_DISPENSING_SOLENOID) ,TON(Dispensing,500,0) ];',
  'XIC(RING_DISPENSING_SOLENOID)XIC(ASSEMBLY_HOPPER_FULL)OTL(Ring_Delivered);',
  'XIC(Dispensing.DN)[XIC(Ring_Delivered) CTD(Ring_Queue,5,0) ,XIO(Ring_Delivered) RES(Ring_Queue) ,OTU(Ring_Delivered) ];',
  'XIO(RING_ASSEMBLED)OTL(Assembled);',
  'XIO(ASSEMBLY_DETECT)XIC(Assembled)MOV(1,IN_VALUE);',
  'XIC(Track_Watch.DN)RES(CNTRL);',
  'XIO(ASSEMBLY_DETECT)[FFL(IN_VALUE,Array[0],CNTRL,10,0) ,XIO(Assembled) MOV(0,IN_VALUE) ,OTU(Assembled) ];',
  '[XIO(ASSEMBLY_DETECT) RES(Track_Watch) ,XIC(Running) RTO(Track_Watch,10000,0) ];',
  'XIC(REJECT_AREA_DETECT)FFU(Array[0],OUT_VALUE,CNTRL,10,0);',
  '[XIC(REJECT_AREA_DETECT) ,XIC(REJECT_SOLENOID) ]XIC(E_STOP)EQU(OUT_VALUE,0)XIO(Reject_timer.DN)[OTE(REJECT_SOLENOID) ,TON(Reject_timer,100,0) ];',
  'XIC(Reject_timer.DN)MOV(1,OUT_VALUE);',
];

/** Tags BytronicsMc_2 adds to the original's 64. */
export const BYTRONICS_MC2_NEW_TAGS: TagDef[] = [
  { name: 'E_STOP', dataType: 'BOOL', alias: 'Local:1:I.Data.12', description: 'Emergency stop (N/C, ON when healthy)' },
  { name: 'Peg_Window', dataType: 'BOOL', description: 'A peg is between the peg sensor and the end of the sort station' },
  { name: 'Ring_Delivered', dataType: 'BOOL', description: 'The hopper saw a ring arrive during this dispense' },
  { name: 'Track_Watch', dataType: 'TIMER', value: { PRE: 10000, ACC: 0 }, description: 'Belt running time since a part last entered the reject tracking zone' },
];

export function bytronicsMc2Project(): ProjectDef {
  const p = bytronicsMc1Project();
  const tags = [...(p.tags ?? []), ...BYTRONICS_MC2_NEW_TAGS];
  tags.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  p.tags = tags;
  (p.programs[0].routines[0] as RLLRoutineDef).rungs = BYTRONICS_MC2_RUNGS.map((text) => ({ text }));
  return p;
}
