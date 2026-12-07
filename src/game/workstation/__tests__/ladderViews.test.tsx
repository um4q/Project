/**
 * Server-rendered graphical ladder editor parts (no DOM): the Toolbox, the
 * right-click menu, the editor with its favourites strip and empty-routine
 * hint, the inline operand editor, and the operand autocomplete.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ProjectDef } from '../../../plc';
import { Bay } from '../../../sim/bay';
import { MACHINES } from '../../../sim/machines';
import { bytronicsMc1Project } from '../../../sim/projects/bytronicsMc1';
import { sampleProject } from '../../../sim/rack';
import { LadderContextMenu, type MenuItem } from '../LadderContextMenu';
import { LadderEditor } from '../LadderEditor';
import { OperandEditor, guessNewTag } from '../OperandEditor';
import { Toolbox } from '../Toolbox';
import { verifyForBay } from '../hardware';
import { suggestOperands, undefinedTagName } from '../tagSuggest';
import type { WsApi } from '../wsTypes';

const place = { x: 0, z: 0, rotationY: 0 };
const noop = () => {};

function bay2(project?: ProjectDef): Bay {
  const bay = new Bay('bay2', MACHINES.bytronic, place);
  bay.loadDefault(true);
  if (project) bay.edit(project);
  return bay;
}

function apiFor(bay: Bay): WsApi {
  return {
    bay,
    apply: (p) => bay.edit(p),
    toast: noop,
    ask: noop,
    openRoutine: noop,
    openTags: noop,
    openModule: noop,
    openAoi: noop,
    addWatch: noop,
    verify: verifyForBay(bay),
  };
}

/** The ladder routine `name` of the first program. */
function rll(p: ProjectDef, name: string) {
  const r = p.programs[0].routines.find((x) => x.name === name);
  if (!r || r.type !== 'RLL') throw new Error(`no ladder routine ${name}`);
  return r;
}

const main = (bay: Bay) => {
  const prog = bay.project.programs[0];
  return { program: prog.name, routine: prog.mainRoutine ?? 'MainRoutine' };
};

describe('Toolbox', () => {
  it('lists the structure items and the instruction categories, with no routine open', () => {
    const html = renderToStaticMarkup(<Toolbox api={apiFor(bay2())} />);
    expect(html).toContain('data-testid="toolbox"');
    for (const m of ['#RUNG', '#BRANCH', 'XIC', 'XIO', 'OTE', 'TON', 'CTU', 'MOV', 'EQU']) expect(html).toContain(`data-mnemonic="${m}"`);
    expect(html).toContain('No routine open');
    expect(html).toContain('draggable="true"');
  });

  it('shows the Add-On Instructions of the project in their own category', () => {
    const p = bytronicsMc1Project();
    const names = (p.addOnInstructions ?? []).map((a) => a.name);
    expect(names.length).toBeGreaterThan(0);
    const html = renderToStaticMarkup(<Toolbox api={apiFor(bay2(p))} />);
    expect(html).toContain('Add-On');
    for (const n of names) expect(html).toContain(`data-mnemonic="${n}"`);
  });

  it('a project without Add-On Instructions says so', () => {
    const html = renderToStaticMarkup(<Toolbox api={apiFor(bay2(sampleProject(MACHINES.threeMotor)))} />);
    expect(html).toContain('This project has no Add-On Instructions.');
  });
});

describe('ladder context menu', () => {
  it('renders actions with shortcuts, disabled items, separators and headers', () => {
    const items: MenuItem[] = [
      { header: 'XIC START' },
      { label: 'Cut', keys: 'Ctrl+X', action: noop },
      { label: 'Paste after', keys: 'Ctrl+V', disabled: true, action: noop },
      'sep',
      { label: 'Delete', keys: 'Del', danger: true, action: noop },
    ];
    const html = renderToStaticMarkup(<LadderContextMenu x={10} y={20} items={items} onClose={noop} />);
    expect(html).toContain('data-testid="ladder-menu"');
    expect(html).toContain('XIC START');
    expect(html).toContain('Ctrl+X');
    expect(html).toContain('Paste after');
    expect(html).toMatch(/aria-disabled="true" class="lx-menu-item disabled"><span class="lb">Paste after/);
    expect(html).toMatch(/class="lx-menu-item danger"><span class="lb">Delete/);
    expect(html).toContain('lx-menu-sep');
    expect(html.match(/role="menuitem"/g)?.length).toBe(3);
  });
});

describe('graphical ladder editor', () => {
  it('draws every rung with hit boxes per instruction and the favourites strip', () => {
    const bay = bay2();
    const { program, routine } = main(bay);
    const html = renderToStaticMarkup(<LadderEditor api={apiFor(bay)} program={program} routine={routine} selected={null} onSelect={noop} focusTick={0} />);
    expect(html).toContain('data-testid="ladder-favourites"');
    expect(html).toContain('data-mnemonic="XIC"');
    expect(html).toContain('data-mnemonic="OTE"');
    expect(html).toContain('Ring_Queue');
    expect(html).toContain('data-rung="0"');
    expect(html).not.toContain('Empty routine.');
  });

  it('the favourites strip can be hidden, and an empty routine shows the drop hint', () => {
    const bay = bay2();
    const { program, routine } = main(bay);
    const p = structuredClone(bay.project);
    rll(p, routine).rungs = [];
    bay.edit(p);
    const html = renderToStaticMarkup(
      <LadderEditor api={apiFor(bay)} program={program} routine={routine} selected={null} onSelect={noop} focusTick={0} showFavourites={false} />,
    );
    expect(html).not.toContain('data-testid="ladder-favourites"');
    expect(html).toContain('Empty routine.');
  });
});

describe('operand editor', () => {
  it('one labelled input per operand, with ? shown as empty', () => {
    const bay = bay2();
    const { program, routine } = main(bay);
    const html = renderToStaticMarkup(
      <OperandEditor
        api={apiFor(bay)}
        program={program}
        routine={routine}
        rung={0}
        id={0}
        instr={{ kind: 'instr', mnemonic: 'TON', operands: ['?', '2000', '0'] }}
        focus={0}
        left={0}
        top={0}
        onCommit={noop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('data-testid="operand-editor"');
    expect(html.match(/class="lx-opinput/g)?.length).toBe(3);
    expect(html).toContain('value="2000"');
    expect(html).toMatch(/Timer/i);
    expect(html).toMatch(/Preset/i);
  });

  it('guesses the type of a tag to create from the operand it fills', () => {
    const bay = bay2();
    const { program, routine } = main(bay);
    const p = structuredClone(bay.project);
    rll(p, routine).rungs[0].text = 'XIC START TON ? 1000 0 ;';
    expect(guessNewTag(p, program, routine, 0, 1, ['Run_Tmr', '1000', '0'], 0, 'Run_Tmr')).toEqual({ name: 'Run_Tmr', dataType: 'TIMER' });
  });
});

describe('operand autocomplete', () => {
  it('suggests tags by prefix, fitting types first, and members after a dot', () => {
    const bay = bay2();
    const { program, routine } = main(bay);
    const p = structuredClone(bay.project);
    (p.tags ??= []).push({ name: 'Run_Tmr', dataType: 'TIMER' });
    const bits = suggestOperands(p, program, routine, 'bit', 'STA');
    expect(bits[0].text).toBe('START');
    const members = suggestOperands(p, program, routine, 'bit', 'Run_Tmr.D').map((s) => s.text);
    expect(members).toContain('Run_Tmr.DN');
    const timers = suggestOperands(p, program, routine, 'timer', 'Run');
    expect(timers[0]).toMatchObject({ text: 'Run_Tmr', fit: true });
    expect(suggestOperands(p, program, routine, 'immediate', '1')).toEqual([]);
  });

  it('names an operand tag that does not exist, ignoring literals and existing tags', () => {
    const bay = bay2();
    const { program } = main(bay);
    const p = bay.project;
    expect(undefinedTagName(p, program, 'bit', 'Nope_Bit')).toBe('Nope_Bit');
    expect(undefinedTagName(p, program, 'bit', 'START')).toBeNull();
    expect(undefinedTagName(p, program, 'source', '42')).toBeNull();
    expect(undefinedTagName(p, program, 'bit', '?')).toBeNull();
    expect(undefinedTagName(p, program, 'immediate', 'Nope')).toBeNull();
  });
});
