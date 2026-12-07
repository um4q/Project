/**
 * Small drawn symbols of ladder instructions for the toolbox and the
 * favourites strip: contact -| |-, coil -( )-, box, branch and rung.
 */
import { getInstruction } from '../../plc';
import { symbolLetter } from './operandInfo';
import { DRAG_BRANCH, DRAG_RUNG } from './ladderShared';

export type IconShape = 'contact' | 'coil' | 'box' | 'branch' | 'rung';

/** Drawing shape of a toolbox item (unknown mnemonics, e.g. Add-On Instructions, are boxes). */
export function iconShape(mnemonic: string): IconShape {
  if (mnemonic === DRAG_BRANCH) return 'branch';
  if (mnemonic === DRAG_RUNG) return 'rung';
  const def = getInstruction(mnemonic);
  if (!def || def.box) return 'box';
  return def.kind === 'input' || def.kind === 'either' ? 'contact' : 'coil';
}

export function InstrIcon({ mnemonic, className }: { mnemonic: string; className?: string }) {
  const shape = iconShape(mnemonic);
  const letter = shape === 'contact' || shape === 'coil' ? symbolLetter(mnemonic) : '';
  const cls = `lx-icon ${shape}${className ? ` ${className}` : ''}`;
  return (
    <svg className={cls} width={30} height={16} viewBox="0 0 30 16" aria-hidden="true">
      {shape === 'contact' && (
        <>
          <path className="ln" d="M0 8 H10 M20 8 H30" />
          <path className="sy" d="M11 2 V14 M19 2 V14" />
          {letter === '/' && <path className="sy" d="M12.5 13 L17.5 3" />}
          {letter.length > 1 && <circle className="dot" cx={15} cy={8} r={1.6} />}
        </>
      )}
      {shape === 'coil' && (
        <>
          <path className="ln" d="M0 8 H9 M21 8 H30" />
          <path className="sy" d="M12 2 Q8 8 12 14 M18 2 Q22 8 18 14" />
          {letter.length === 1 && (
            <text className="lt" x={15} y={11} textAnchor="middle">
              {letter}
            </text>
          )}
          {letter.length > 1 && <circle className="dot" cx={15} cy={8} r={1.6} />}
        </>
      )}
      {shape === 'box' && (
        <>
          <path className="ln" d="M0 8 H6 M24 8 H30" />
          <rect className="sy" x={6.5} y={2} width={17} height={12} rx={1} />
          <path className="ln" d="M9 5.5 H17 M9 8.5 H21 M9 11.5 H15" />
        </>
      )}
      {shape === 'branch' && (
        <>
          <path className="ln" d="M0 5 H30" />
          <path className="sy" d="M7 5 V12 H23 V5" />
        </>
      )}
      {shape === 'rung' && (
        <>
          <path className="sy" d="M2 1 V15 M28 1 V15" />
          <path className="ln" d="M2 8 H28" />
        </>
      )}
    </svg>
  );
}
