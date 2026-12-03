# BytronicsMc_1: how the original project was imported

Bay 2 (the Bytronic Industrial Control Trainer) is a replica of the trainee's own
project file `BytronicsMc_1.ACD`. Its logic is installed as the built-in save
file **BytronicsMc_1**. This note records how that file was read, so the import
can be checked or repeated. The data itself lives in
`src/sim/projects/bytronicsMc1.ts`.

## Archive layout

The `.ACD` file is a text header (save history: created 2019-09-04, last saved
2025-06-26) followed by gzip members. A directory at the end of the file lists the
embedded database files with their offsets. A nested, older copy of the same
database is stored inside the `QuickInfo.XML` region and was ignored. The current
files are:

| File | What it holds |
| --- | --- |
| `Comps.Dat` | Component records: controller, tasks, programs, routines, tags, data types, modules |
| `SbRegion.Dat` | Rung and function-block region text, with tags as `@<object id>@` |
| `OfflineChangelog.Dat` | UTF-16 XML: data type layouts and the live tag list with data types and dimensions |
| `Comments.Dat` | Descriptions and rung comments. This project has none |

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
- MainTask (continuous, watchdog 500 ms), MainProgram and MainRoutine. MainProgram
  has no program tags.
- 66 controller tags. Values: `Clear` PRE 3000, `Sort_Timer` PRE 500, `Delay`
  PRE 2000, `Dispensing` PRE 500, `Reject_timer` PRE 100, `Ring_Queue` PRE 5,
  `CNTRL` LEN 10. Everything else is 0, including `Array` DINT[10].
- 14 I/O aliases: inputs `Local:1:I.Data.0..8` and outputs `Local:1:O.Data.0..4`.
- Three Add-On Instructions inherited from the template (`DT1`, `FirstOrder`,
  `MultiCapa`). They are function-block process models and MainRoutine does not
  call them. Their parameters, local tags and block chains are kept. Their
  block settings are not, and LogixSim does not execute function-block logic.

Six deleted tags are still in the archive's records (`Ring_Queu`, `Chain_Detect`,
`chai`, `Dispense_Delay`, `Ring`, `CTRL`). They are not in the live tag list and
were left out.

## Differences that remain

- The original analog module reports raw INT counts. LogixSim's embedded analog
  module reports scaled REAL values. MainRoutine does not use analog I/O.
- Catalog numbers are LogixSim's own (`LX-C24E`, `LX-E16DIO`, `LX-E4AI2AO`).
