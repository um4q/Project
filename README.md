# LogixSim

A 3D PLC training game. You play a controls technician in a training plant: walk the floor in first person, program machines at a PLC workstation that works like a Logix-style editor, and watch your logic drive Factory-style 3D machines. Whatever logic you write is exactly what drives the machines.

> LogixSim is an independent training game. It copies how industrial controller software behaves; it is not affiliated with, and does not use the names, logos or artwork of, any PLC or simulation vendor.

## Status

**Basic playable lab: done.** Six working bays in a walkable 3D training plant, each with a simulated machine, an operator panel, an I/O cabinet with a live controller rack, and a laptop that opens the ladder workstation. Every bay's default built-in project is downloaded and running when the game starts.

Bay 2 (Bytronic Industrial Control Trainer) is an exact replica of the trainee's own project **BytronicsMc_1**: its controller with embedded I/O is the bay's hardware, and its 15-rung MainRoutine runs the trainer unmodified as the bay's default, read-only built-in save file. **Lab 10 sample** (LogixSim's sample solution) is bay 2's second built-in. How the original was imported: `docs/bytronicsMc1-import.md`.

Not built yet: Structured Text, SFC and FBD routines (ladder only; Add-On Instructions are kept and shown read-only but not executed), the scene editor / sandbox, career and troubleshooting missions, trends, sound.

## Playing

`npm run dev`, open the printed URL and click to enter the plant.

| Key | Action |
|---|---|
| W A S D / arrows (Shift to run) | Walk |
| Mouse | Look (click the plant to capture the mouse) |
| E or left click | Use the button / laptop / I/O cabinet door under the crosshair (hold for momentary pushbuttons; an E-stop latches on one press and releases on the next) |
| Tab | Tablet: bay I/O map with live LEDs, alarms, machine stats, watch list, quick Run/Program, any bay |
| V | Orbit camera around the nearby machine (mouse to circle, wheel to zoom, V again to walk) |
| Esc | Close the open panel / pause menu (settings, save projects, reset machine, reload the default project, controls help) |

Walk into a bay, press **Start** on its panel (the traffic lights start by themselves), and use the **laptop** to open the PLC workstation: the ladder routine with live power flow, tags, Verify / Download / Run, errors and a watch list. The camera frames the machine in the strip on the right while you work, and returns you to where you stood when the workstation closes. Edits are downloaded with **Download** (Ctrl+D) and run with **Run** (Ctrl+Shift+R or Alt+R; Ctrl+Shift+P or Alt+P for Program).

**Save files.** The workstation header shows the open save file. **Save** (Ctrl+S) writes to it, **Save As** (Ctrl+Shift+S) makes a new one, and **Open** (Ctrl+O) lists the bay's save files with Rename, Duplicate, Delete, Export and Import (`.lsim.json`). Opening a save file downloads it and goes to Run; one that does not verify, or was made for another machine's controller or rack (marked *other machine* in the list), only goes into the editor. Built-in save files are read-only: Save opens Save As, and Duplicate makes an editable copy. Save files live in the browser, per bay; the header **Export** / **Import** move the editor project in and out as a file. On the next page load every bay's working copy is restored, downloaded and run; one that cannot be downloaded (verify errors, or a *Hardware mismatch* shown in the header) stays in the editor while the default project runs. When the browser's storage is too full to keep the working copy, the project in the editor becomes *Untitled* (and the message says so), so a page reload can never show an old working copy under a save file's name.

Developer URLs: `?preview=bytronic` or `?preview=bay2` (one machine with an orbit camera and a control strip), `?ws=bay2` (open a bay's workstation), `?tablet`, `?cam=x,z,yawDeg[,pitchDeg[,eyeY]]` (spawn pose, skips the click-to-enter splash), `?debug` (exposes `window.__lsim = { gl, world, store }`), `?stats` (logs draw calls and triangles once), `?nomachines` (lab without the machine views, for draw-call budgeting).

## Setup

Requires Node.js 20+.

```bash
npm install
npm test            # all Vitest tests (headless engine)
npm run typecheck   # TypeScript, no emit
npm run dev         # the game (Vite dev server)
npm run build       # typecheck + production build
npm run bench:scan  # scan-time performance test only
```

## PLC engine architecture

The PLC engine is headless and has no UI dependencies (`src/plc`). The game will only display it.

```
src/plc/
  core/       data types, values and Logix numeric conversion, tag database, operand refs, runtime, faults
  expr/       tokenizer, Pratt parser and typed compiler for expressions (CPT/CMP, subscripts; reused by ST)
  ladder/     rung model, neutral text parser/serializer, routine compiler, instruction groups
  engine/     project model, I/O chassis, project compiler (Verify), controller (modes, scan loop, scheduling)
  __tests__/  Vitest tests
```

- **Deterministic time.** The controller runs on virtual time. `controller.advance(ms)` runs every task scan due in `[now, now + ms)`; the continuous task scans every `scanPeriodMs` (default 10 ms). Periodic tasks run at their period, higher priority first when due together. Scene physics (Stage 7) steps at 5 ms and calls the same API, so a whole plant can be simulated in tests without a browser.
- **Scan.** Read input image → run the main routine of each program in the task (JSR'd routines run when called) → write output image.
- **Compile, then run.** Download compiles every rung into closures bound directly to tag storage. Verify and Download share the compiler, so Download is blocked whenever Verify reports an error.
- **Prescan.** Entering Run prescans every routine once: OTE outputs are cleared, TON timers reset, TOF accumulators set to preset, one-shot storage bits primed, CTU/CTD `.CU`/`.CD` set, FIFO loads and unloads armed. Then the first scan of each program runs with `S:FS` set.
- **Faults.** Array subscripts out of range (Type 4 Code 20), divide by zero (Type 4 Code 4, major in LogixSim), negative timer preset/accumulator (Type 4 Code 34), JSR/SBR/RET parameter mismatch (Type 4 Code 31) and task watchdog (Type 6 Code 1) stop the controller. The fault record holds the task, program, routine, rung, element and instruction (also for faults raised during prescan). Arithmetic overflow is a minor fault (sets `S:V` and `S:MINOR`). A program's fault routine (instruction faults) and the Controller Fault Handler program run once when a major fault occurs; without GSV/SSV they cannot clear it yet.
- **Online view data.** Each ladder routine exposes `power` (power flow out of every element, in the pre-order ids of `walkRung`), `rungIn` and `scanned` (the scan id that last executed each rung, compared with `Runtime.scanId`, so rungs skipped by JMP/RET show as not scanned) through `controller.ladderState(program, routine)`.

### Using the engine

```ts
import { Controller, ladderProject } from './src/plc';

const plc = new Controller();
const result = plc.download(
  ladderProject({
    modules: [{ slot: 1, catalog: 'LX-IQ16' }, { slot: 2, catalog: 'LX-OB16' }],
    tags: [
      { name: 'Start', dataType: 'BOOL', alias: 'Local:1:I.Data.6' },
      { name: 'Stop', dataType: 'BOOL', alias: 'Local:1:I.Data.7' },
      { name: 'Motor', dataType: 'BOOL', alias: 'Local:2:O.Data.0' },
    ],
    rungs: ['[XIC Start ,XIC Motor ] XIC Stop OTE Motor ;'],
  }),
);
if (!result.ok) console.log(result.errors);   // verify errors with program/routine/rung/operand
plc.setMode('RUN');
plc.io.setInput(1, 7, true);                  // Stop is normally closed
plc.io.setInput(1, 6, true);                  // press Start
plc.advance(10);                              // one 10 ms scan
plc.io.getOutput(2, 0);                       // true: motor running
plc.readNumber('Motor');                      // 1
```

### Ladder neutral text

Each rung has a text form; the text and the graphics (Stage 2) edit the same rung.

```
[XIC Start ,XIC Run ] XIC Stop OTE Run ;          spaced form
[XIC(Start) ,XIC(Run) ]XIC(Stop)OTE(Run);         paren (export) form
```

Both forms parse; `?` marks a missing operand. Whole routines can be pasted: one rung per `;`, with `// comment` lines (attached to the next rung) or `RC: "comment";` / `N: rung;` lines.

### Instruction set

| Tab | Instructions |
|---|---|
| Bit | XIC, XIO, OTE, OTL, OTU, ONS, OSR, OSF |
| Timer/Counter | TON, TOF, RTO, CTU, CTD, RES |
| Compare | EQU, NEQ, LES, LEQ, GRT, GEQ, LIM, CMP |
| Compute/Math | ADD, SUB, MUL, DIV, MOD, NEG, ABS, SQR, CPT |
| Move/Logical | MOV, MVM, CLR, AND, OR, XOR, NOT, COP, FLL |
| File/Shift | BSL, BSR, FFL, FFU, LFL, LFU |
| Program Control | JSR, SBR, RET, JMP, LBL, MCR, AFI, NOP |

Data types: BOOL, SINT, INT, DINT, REAL, TIMER, COUNTER, CONTROL, FBD_TIMER, FBD_COUNTER, MOVING_STD_DEV, arrays up to 3 dimensions, and user-defined types. Operands support members, subscripts (constant, tag or expression), bit access (`Data[0].3`, `MyDint.[Idx]`), aliases (`Local:1:I.Data.8`), controller and program scope, and status flags `S:FS`, `S:N`, `S:Z`, `S:V`, `S:C`, `S:MINOR`. Tag names are case-insensitive.

Numeric rules follow Logix: integer math is 32-bit with wrap-around (overflow sets `S:V`; integer ADD/SUB also set `S:C`), any REAL operand switches the operation to single precision (integer operands are converted to REAL first), REAL→integer conversion rounds half to even, narrowing integer stores keep the low bits, integer division truncates toward zero, and SQR of an integer into an integer truncates. Logical instructions (AND, OR, XOR, NOT, MVM) zero-fill smaller integer operands; all other instructions sign-extend.

#### Behaviour notes

- Timer and counter Preset/Accum, and file/shift Length/Position, are immediate operands written into the tag (`.PRE`/`.ACC`, `.LEN`/`.POS`) at download; at run time the instruction uses the live members.
- Prescan: OTE cleared; TON reset; TOF `.ACC = .PRE`; RTO keeps `.ACC`/`.DN`; ONS/OSR storage set; OSF storage cleared; CTU/CTD `.CU`/`.CD` set; FFL/LFL `.EN` and FFU/LFU `.EU` set; BSL/BSR cleared.
- FFU/LFU on an empty queue return 0 to the destination. `FLL 0 Udt[0] n` clears structure arrays. COP and FLL do not accept BOOL operands (BOOL arrays are bit-packed in Logix).
- JSR/SBR/RET: atomic parameters convert like MOV; structure and array parameters must match exactly (else Type 4 Code 31). A RET with fewer values than the JSR expects faults; extra values are ignored. JMP labels are local to a routine.
- LogixSim deviations: divide by zero is a major fault (Logix logs a minor fault); JSR input count vs SBR parameter count is checked at Verify; COP stops at the end of the source array; COP between different structure types is not supported. A JMP into or out of an MCR zone pairs MCRs by execution order. BOOL arrays are not rounded up to multiples of 32.

#### Limits

Scan period and periodic task period 0.1 ms–2000 s, watchdog 1 ms–2000 s, at most 1,000,000 values per tag, branches nested at most 32 deep, JSR nesting 32 levels. `advance(ms)` requires a finite `ms >= 0`. A 200-rung mixed program scans in about 25 µs (median) on the test machine; `npm run bench:scan` prints the figures.

### I/O modules

The local chassis has the controller in slot 0 and modules from slot 1. Each module creates `Local:<slot>:I` and/or `Local:<slot>:O` tags.

| Catalog | Module | Tags |
|---|---|---|
| LX-IQ16 | 16-pt 24 V DC input | `Local:s:I.Data` (bits 0–15), `.Fault` |
| LX-OB16 | 16-pt 24 V DC output | `Local:s:O.Data` (bits 0–15); `Local:s:I.Data` readback |
| LX-IF4 | 4-ch analog input, 0–10 V / 0–5 V / 1–5 V / 4–20 mA | `Local:s:I.Ch0Data`…`Ch3Data` (REAL, engineering units), `ChNUnderrange`/`ChNOverrange` |
| LX-OF2 | 2-ch analog output | `Local:s:O.Ch0Data`, `Ch1Data` (REAL, engineering units) |
| LX-E16DIO | Embedded 16 in / 16 out DC (compact controller) | `Local:s:I.Data`, `Local:s:O.Data` on one slot |
| LX-E4AI2AO | Embedded 4-ch analog in / 2-ch analog out | `Local:s:I.Ch0Data`…`Ch3Data`, `Local:s:O.Ch0Data`, `Ch1Data` |

Analog channels scale linearly from the signal range to `lowEng`…`highEng` (configured per channel in the module definition). The scene side uses `controller.io`: `setInput`, `getOutput`, `setAnalogInput` (volts or mA), `setAnalogInputEng`, `getAnalogOutput`. I/O forces (`io.addForce(path, value)`, `io.forcesEnabled`) apply to input and output points, also through alias names.

### Project files

A project (`ProjectDef`, see `src/plc/engine/project.ts`) holds the controller, UDTs, Add-On Instruction definitions, controller tags, I/O modules, tasks, and programs with their tags and routines. Ladder rungs are stored as neutral text. Add-On Instructions (parameters, local tags, function block logic) are kept with the project and shown read-only in the workstation; they are not executed, and calling one from a rung is a verify error.

Save files (`src/sim/saves.ts`) are per bay: built-in ones come from the machine's presets, user ones are stored in localStorage (`logixsim.saves.<bayId>`) with a pointer to the open one; the editor's working copy is `logixsim.bay.<bayId>`. Exported save files are JSON `{ format: 'logixsim-save', version, machine, name, description?, project }`; Import also reads a bare project. Import refuses a file whose parts have the wrong type (for example a catalog number that is not text, or a module without a slot number); everything else is left to Verify.

## Bays and I/O maps

Bays 1 and 3–6 have the standard rack: an LX-C30 controller, slot 1 LX-IQ16 (machine inputs `Local:1:I.Data.x`), slot 2 LX-OB16 (outputs `Local:2:O.Data.x`), slots 3–4 spare digital modules, slot 5 LX-IF4 (`Local:5:I.ChNData`), slot 6 LX-OF2. The starter project creates an alias tag for every point (names below). Points marked *added* extend the work-order I/O on spare points.

Bay 2 has BytronicsMc_1's own hardware: the embedded I/O controller LX-C24E (`Template`), with `Discrete_IO` (LX-E16DIO, `Local:1:I.Data.x` / `Local:1:O.Data.x`) and `AI_AO_Module` (LX-E4AI2AO, `Local:2`). A download made for a different controller or rack is refused, and the controller keeps running what it has. Its names below are BytronicsMc_1's tags; points marked *no tag* are wired to the trainer but BytronicsMc_1 has no alias for them (the Lab 10 sample aliases every point). The tablet, the module view and the station signs show such points as "(no tag)", and only unwired points as spare.

| Bay | Machine | Inputs | Outputs | Analog |
|---|---|---|---|---|
| 1 | Three-motor panel | 0–2 M1_Aux..M3_Aux *added*, 8 Start_1 (N/O), 9 Start_2 (N/O), 12 Shut_Down (N/C), 13 E_Stop (N/C) | 0 M1, 1 M2, 2 M3 | – |
| 2 | Bytronic Industrial Control Trainer | 0 CHAIN_PEG_DETECT, 1 SORT_AREA_DETECT, 2 ASSEMBLY_HOPPER_FULL, 3 RING_ASSEMBLED (normally ON), 4 ASSEMBLY_DETECT, 5 REJECT_AREA_DETECT, 6 START (N/O), 7 STOP (N/C), 8 BELT_PEG_DETECT; *no tag*: 9 sort return, 10 reject return, 11 gauge area, 12 E-stop (N/C) | 0 CHAIN_CONVEYOR, 1 SORTING_SOLENOID, 2 RING_DISPENSING_SOLENOID, 3 REJECT_SOLENOID, 4 BELT_CONVEYOR; *no tag*: 5 gauge head solenoid, 6–8 stack light green/amber/red | `Local:2` Ch0 gauge head 0–5 V = 30–35 mm (30.0 bare peg, +1 mm per ring), *no tag* |
| 3 | Traffic light intersection | 0 NS_Car_Waiting, 1 EW_Car_Waiting *added*, 8 Start_PB (N/O), 9 Stop_PB (N/C) | 0–2 NS red/amber/green, 5–7 EW red/amber/green | – |
| 4 | Batch tank | 0 Tank_Full, 1 Temp_OK, 2 Tank_Empty, 8 Start_PB (N/O), 9 Stop_PB (N/C) *added* | 0 Fill_Valve_1, 1 Fill_Valve_2, 2 Drain_Valve, 3 Heater, 4 Blend_Motor | Ch0 TT1 0–100 °C, Ch1 LT1 0–100 % *added* (4–20 mA) |
| 5 | Ink colour run | 8 START (N/O), 9 STOP (N/C) *added* | 0–6 PMP_1..PMP_7 (cyan, magenta, yellow, black, white, red, blue), 7 Blender, 8 Drain_Valve *added* | Ch0 LT1 0–2 m (4–20 mA) |
| 6 | Flow skid | 8 FT_Pulse (5 pulses/L), 9 Start_PB (N/O), 10 Stop_PB (N/C) *added* | 0 Pump_Run, 1 Alarm_Lamp *added* | Ch0 TT −50..80 °C, Ch1 PT 0–800 kPa (4–20 mA) |

Built-in projects (ladder, the default one loaded at start): bay 2 BytronicsMc_1 (the trainee's original) and Lab 10 sample (start/stop, ring sorting with tracking, chute queue counting, dispensing, reject tracking), traffic light and batch tank Lab 17 sequences, ink colour run and three-motor Lab 18 sequences, flow skid Lab 16 flow calculation in a JSR subroutine (`FlowCalc`) with temperature/pressure alarms.

## Code map

```
src/plc/    headless controller engine (see above)
src/sim/    deterministic machine simulations (5 ms steps), bays (machine + controller + rack), world layout
src/game/   React Three Fiber game: lab/ (building, bays, panels, cabinet, player, camera framing), machines/ (3D views),
            workstation/ (PLC editor and tablet), ui/ (HUD, pause menu), store.ts (zustand)
```

The simulation never imports the renderer: `src/sim/__tests__` run whole machines with their built-in programs headless (e.g. BytronicsMc_1 runs the trainer, every ring reaches the chute, the batch tank completes a cycle).

## Extending the engine

### Adding a ladder instruction

1. Pick the group file in `src/plc/ladder/instructions/` (or create one and add it to `index.ts`).
2. Add an `InstructionDef`: mnemonic, toolbar category, title, `kind` (`input` for conditions, `output` otherwise), operand list in Logix order, and `compile(c)`.
3. In `compile`, use the `InstrCompiler` helpers (`c.bit`, `c.source`, `c.dest`, `c.struct`, `c.span`, `c.expression`, `c.immediate`…). They report verify errors themselves. Return `{ exec(rungIn) { …; return rungOut }, prescan() { … } }`.
4. Keep `exec` allocation-free and store hidden per-tag state on the tag's structure under a `Symbol` key.
5. Add tests in `src/plc/__tests__/`.

### Adding a machine

1. Create `src/sim/machines/<name>.ts` exporting a `MachineDef` (`src/sim/types.ts`): the I/O list, a `create(seed)` that returns a `BaseMachine` subclass (`src/sim/machineBase.ts`) with panel controls, indicators, `update(dt, io)` physics, `reset()` and render `state`, and a working `sample` ladder program. Optional: `rack` (its own controller and modules instead of the standard rack) and `presets` (built-in save files).
2. Register it in `src/sim/machines/index.ts` and give it a bay in `BAY_LAYOUT` (`src/sim/world.ts`).
3. Add a view in `src/game/machines/<Name>View.tsx` (bay-local frame, machine area x −4..4, z −3.5..1.5, animate from `bay.machine.state` in `useFrame`) and register it in `src/game/machines/index.ts`.
4. Add a headless end-to-end test in `src/sim/__tests__/`.
