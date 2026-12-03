# BytronicsMc_1: how the original project was imported

Bay 2 (the Bytronic Industrial Control Trainer) is a replica of the trainee's own
project file `BytronicsMc_1.ACD`. Its logic is installed as the built-in save
file **BytronicsMc_1**. This note records how that file was read, so the import
can be checked or repeated. The data itself lives in
`src/sim/projects/bytronicsMc1.ts`.

## How bay 2 uses the project

- Bay 2 has two built-in save files: **BytronicsMc_1** (the default) and
  **Lab 10 sample** (LogixSim's sample solution). Built-in save files are
  read-only: they cannot be overwritten, renamed or deleted. Save As or
  Duplicate makes an editable copy.
- At startup the bay loads BytronicsMc_1, downloads it and puts the controller
  in Run, so the trainer runs the original 15 rungs unmodified.
- The bay's rack is the project's own hardware: controller `Template` (a compact
  controller with embedded I/O), `Discrete_IO` in slot 1 and `AI_AO_Module` in
  slot 2. A project made for a different controller or module layout is refused
  at download, and the controller keeps running what it has.

## Archive layout

The `.ACD` file is a text header (save history: created 2019-09-04, last saved
2025-06-26) followed by gzip members. A directory at the end of the file lists the
embedded database files with their offsets. A nested, older copy of the same
database is stored inside the `QuickInfo.XML` region and was ignored. The current
files are:

| File | What it holds |
| --- | --- |
| `Comps.Dat` | Component records: controller, tasks, programs, routines, tags, data types, modules, Add-On Instructions |
| `SbRegion.Dat` | Rung and function-block region text, with tags as `@<object id>@` |
| `OfflineChangelog.Dat` | UTF-16 XML: data type layouts (with each member's external access) and the live tag list with data types and dimensions |
| `Comments.Dat` | Descriptions and rung comments. Besides the system texts of EnableIn / EnableOut, it holds one user description, in a record keyed to `DT1`: `NEED TO RUN IN A PERIODIC TASK OR CONTINUOUS TASK EXECUTING AROUND 100ms` |

Every database record starts with the marker `FA FA`, then a 4-byte record length.
In `Comps.Dat` the object id is at +0x16, the parent id at +0x1A and the UTF-16
name at +0x1E. Extended attributes follow as `id(4) len(4) value` runs:

- attribute `0x65` of a tag holds its alias as an id path. For example,
  `@fa446d74@.@30a5cb57@.0` resolves to `Local:1:I.Data.0`.
- tag values live in separate data records under the controller's data
  collection. Each record names its owning tag id at +0xE0, and the value bytes
  are attribute `0x66` at the end of the record.

## Rung order

Rung records in `SbRegion.Dat` carry a region id at +0x0C. The `Region Map`
record in `Comps.Dat` is a table of 16-byte entries `[owner][index][index|-1][region id]`.
The 15 entries owned by MainRoutine give the rung order 0..14.

## Mnemonics

The archive stores some instructions under internal names. The replica uses the
names the ladder editor displays: `MOVE` becomes `MOV`, `LE` becomes `LEQ`, `GE`
becomes `GEQ`, `NE` becomes `NEQ` and `EQ` becomes `EQU`. Preset and accumulator
operands are stored as `?` because their values live in the tag data. The replica
writes the stored values instead, for example `TON(Clear,3000,0)`.

## What was imported

- Controller `Template`: a compact controller with embedded I/O. Local:1
  `Discrete_IO` (16 DC in / 16 DC out) and Local:2 `AI_AO_Module` (4 AI / 2 AO).
  The archive has no descriptions for the two modules.
- MainTask (continuous, watchdog 500 ms), MainProgram and MainRoutine. MainProgram
  has no program tags.
- 64 controller tags. The changelog's tag list has 70 entries: these 64 plus the
  six module tags `Local:1:C/I/O` and `Local:2:C/I/O`, which LogixSim creates
  from the modules. The replica keeps the list's order, which is plain text
  order: `DI0, DI1, DI10..DI15, DI2..DI9` (the same for `DO`).
- Tag values: `Clear` PRE 3000, `Sort_Timer` PRE 500, `Delay` PRE 2000,
  `Dispensing` PRE 500, `Reject_timer` PRE 100, `Ring_Queue` PRE 5, `CNTRL`
  LEN 10. Everything else is 0, including `Array` DINT[10].
- 14 I/O aliases: inputs `Local:1:I.Data.0..8` and outputs `Local:1:O.Data.0..4`.
  No tag descriptions or rung comments exist in the original.
- Three Add-On Instructions inherited from the template (`DT1`, `FirstOrder`,
  `MultiCapa`). They are function-block process models and MainRoutine does not
  call them. Their parameters, local tags and block chains are kept. Only `DT1`
  has a description (see `Comments.Dat` above).

Six deleted tags are still in the archive's records (`Ring_Queu`, `Chain_Detect`,
`chai`, `Dispense_Delay`, `Ring`, `CTRL`). They are not in the live tag list and
were left out.

## Add-On Instruction parameters and local tags

- All three AOIs have the parameters `EnableIn`, `EnableOut`, `CO_RAW` (INT,
  Input) and `PV_RAW` (INT, Output).
- `CO_RAW` and `PV_RAW` carry the same Required / Visible flag pair. The flag
  byte at +0x31a of the parameter record is `0x64` for `CO_RAW` and `0x68` for
  `PV_RAW`: the `0x60` bits (required, visible) are the same, and the low bits
  are the usage, as on `EnableIn` (`0x04`) and `EnableOut` (`0x08`). Both are
  imported as required and visible.
- External access comes from the `ExtAcc` attribute of each member in the
  changelog's AOI data types:

  | Member | `DT1` | `FirstOrder` | `MultiCapa` |
  | --- | --- | --- | --- |
  | `EnableIn`, `EnableOut` | Read Only | Read Only | Read Only |
  | `CO_RAW` | Read/Write | Read/Write | Read Only |
  | `PV_RAW` | Read Only | Read Only | Read/Write |
  | local tags | None | None | None |

  `MultiCapa` really has `CO_RAW` and `PV_RAW` the other way round from the
  other two. The replica keeps that.
- Local tags are in record (creation) order, as listed under each AOI's tag
  collection in `Comps.Dat`:
  - `DT1`: `DT_Array` (REAL[1000]), `DEDT_01`, `SCL_01`, `SCL_02`
  - `FirstOrder`: `LDLG_01`, `SCL_01`, `SCL_02`
  - `MultiCapa`: `LDLG_03`, `LDLG_01`, `LDLG_02`, `SCL_01`, `SCL_02`
- Each AOI also has one hidden compiler member named `__l...` (INT) and a
  `__BitHost00` member. They are internal and were left out.

## Differences that remain

- The original analog module reports raw INT counts. LogixSim's embedded analog
  module reports scaled REAL values. MainRoutine does not use analog I/O.
- Catalog numbers are LogixSim's own (`LX-C24E`, `LX-E16DIO`, `LX-E4AI2AO`).
- The AOI block settings (scaling ranges, gains, lead / lag time constants,
  dead time) were not decoded. The block chains are kept as text only.
- LogixSim keeps and shows the AOIs' function-block logic but does not execute
  it. Calling an AOI from a rung is a verify error.

## Known behaviour of the original logic

The bay 2 trainer runs the original logic unmodified and does not hide its
limits. Running nonstop, it sorts, assembles and rejects without a jam. These
cases behave as they would on the real trainer, and
`src/sim/__tests__/bytronicsMc1Run.test.ts` tests each one:

- `Clear` holds off the sort for a fixed 3 s after `CHAIN_PEG_DETECT`, and it
  keeps timing while the chain is stopped. A peg needs about 1.7 s of that window.
  If Stop or E-stop is held for 1.3 s or more while a peg is between the peg
  sensor and the end of the sort sensor, the sort fires on that peg and jams the
  chute mouth.
- `E_Stop` (input 12) is not in the logic. `Running` stays latched through an
  E-stop, so the line restarts on release without Start. The hardwired E-stop
  removes actuator power, so a reject pulse during it cannot move the pusher, and
  that peg goes on to the assembled bin.
- Only a download clears the reject tracking FIFO (`CNTRL`). Reset machine with a
  part between `ASSEMBLY_DETECT` and `REJECT_AREA_DETECT` leaves a stale entry, and
  each later part is judged on the result of the part before it.
- The first scan after a download resets `Ring_Queue` whatever the chute holds,
  so rings left in the chute are not counted.

After a jam, or with a stale FIFO or ring count, the way out is Reset machine and
then a download (Open, or Reload default project).
