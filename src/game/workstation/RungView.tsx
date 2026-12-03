/**
 * SVG drawing of one laid-out rung: wires, contacts, coils and boxes, with
 * online highlighting (energized wires green, true contacts/coils filled) and
 * live values in boxes. Rails are drawn by the rung row (CSS) so they run
 * continuously through rung comments.
 */
import { evalPower, L, symbolHalf, clip, textW, type PlacedInstr, type RungLayout } from './ladderLayout';
import { formatValue, symbolLetter, symbolTrue } from './operandInfo';

export interface RungLive {
  /** Power flow of this rung (only while running and scanned) */
  power?: Uint8Array;
  rungIn: boolean;
  /** Wires are energized only while the controller runs and the rung was scanned */
  energized: boolean;
  read(path: string): number | undefined;
}

interface Props {
  layout: RungLayout;
  /** null = offline (no live values) */
  live: RungLive | null;
  errorEls?: Set<number>;
  preview?: boolean;
}

export function RungView({ layout, live, errorEls, preview }: Props) {
  const on = (src: PlacedInstr['powerIn']) => !!live && live.energized && evalPower(src, live.power, live.rungIn);
  return (
    <svg className={`ws-rung-svg${preview ? ' preview' : ''}`} width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`}>
      {layout.wires.map((w, i) => (
        <line key={i} x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} className={on(w.power) ? 'w on' : 'w'} />
      ))}
      {layout.items.map((it) =>
        it.shape === 'box' ? (
          <BoxEl key={it.id} it={it} live={live} err={errorEls?.has(it.id)} />
        ) : (
          <SymbolEl key={it.id} it={it} live={live} err={errorEls?.has(it.id)} powered={!!live && live.energized && evalPower({ k: 'el', id: it.id }, live.power, live.rungIn)} />
        ),
      )}
    </svg>
  );
}

function DescLines({ lines, cx, bottom }: { lines: string[]; cx: number; bottom: number }) {
  if (!lines.length) return null;
  return (
    <text className="desc" textAnchor="middle">
      {lines.map((l, i) => (
        <tspan key={i} x={cx} y={bottom - (lines.length - 1 - i) * L.descLineH}>
          {l}
        </tspan>
      ))}
    </text>
  );
}

function SymbolEl({ it, live, err, powered }: { it: PlacedInstr; live: RungLive | null; err?: boolean; powered: boolean }) {
  const { x, y, w } = it;
  const cx = x + w / 2;
  const sym = it.symbol ?? 'contact';
  const half = symbolHalf(it.instr, sym);
  const letter = symbolLetter(it.instr.mnemonic);
  let isTrue = false;
  if (live) {
    const bit = it.instr.operands.length && it.label !== '?' ? live.read(it.label) : undefined;
    const st = symbolTrue(it.instr.mnemonic, bit);
    isTrue = st === null ? powered : st;
  }
  const missing = it.label === '?';
  return (
    <g className={`sym${isTrue ? ' true' : ''}`}>
      {err && <rect className="err-box" x={x + 2} y={y - 24} width={w - 4} height={40} rx={3} />}
      <DescLines lines={it.descLines} cx={cx} bottom={y - 28} />
      {it.label && (
        <text className={`op${missing ? ' missing' : ''}`} x={cx} y={y - 15} textAnchor="middle">
          {clip(it.label, Math.floor((w - 6) / L.charW))}
        </text>
      )}
      {sym === 'contact' ? (
        <>
          {isTrue && <rect className="hl" x={cx - half} y={y - 10} width={half * 2} height={20} />}
          <line className="s" x1={cx - half} y1={y - 11} x2={cx - half} y2={y + 11} />
          <line className="s" x1={cx + half} y1={y - 11} x2={cx + half} y2={y + 11} />
          {letter === '/' ? (
            <line className="s" x1={cx - half + 3} y1={y + 9} x2={cx + half - 3} y2={y - 9} />
          ) : letter ? (
            <text className="sym-letter" x={cx} y={y + 3.5} textAnchor="middle">
              {letter}
            </text>
          ) : null}
        </>
      ) : (
        <>
          {isTrue && <ellipse className="hl" cx={cx} cy={y} rx={half - 1} ry={10} />}
          <path className="s coil" d={`M ${cx - half + 5} ${y - 11} Q ${cx - half - 3} ${y} ${cx - half + 5} ${y + 11}`} />
          <path className="s coil" d={`M ${cx + half - 5} ${y - 11} Q ${cx + half + 3} ${y} ${cx + half - 5} ${y + 11}`} />
          {letter && (
            <text className="sym-letter" x={cx} y={y + 3.5} textAnchor="middle">
              {letter}
            </text>
          )}
        </>
      )}
      {it.alias && (
        <text className="alias" x={cx} y={y + 23} textAnchor="middle">
          {it.alias}
        </text>
      )}
    </g>
  );
}

function BoxEl({ it, live, err }: { it: PlacedInstr; live: RungLive | null; err?: boolean }) {
  const box = it.box!;
  const bx = it.x + L.boxLead;
  const bw = it.boxW!;
  const bh = it.boxH!;
  const top = it.y - L.boxTop;
  const bitsW = box.bits.length ? L.bitsColW : 0;
  const right = bx + bw - 6 - bitsW;
  let ry = top + L.boxHeader;
  return (
    <g className={`box${box.known ? '' : ' unknown'}`}>
      <DescLines lines={it.descLines} cx={bx + bw / 2} bottom={top - 5} />
      <rect className={`box-rect${err ? ' err' : ''}`} x={bx} y={top} width={bw} height={bh} rx={2} />
      <text className="box-mn" x={bx + 6} y={top + 13}>
        {box.mnemonic}
      </text>
      <text className="box-title" x={bx + 6} y={top + 25}>
        {clip(box.title, Math.floor((bw - 12 - bitsW) / L.descCharW))}
      </text>
      {box.rows.map((r, i) => {
        const y0 = ry;
        ry += L.operandLineH + (r.live && !r.inPlace ? L.valueLineH : 0);
        const v = r.live && live ? live.read(r.live) : undefined;
        const maxChars = Math.max(4, Math.floor((bw - 20 - bitsW - textW(r.label, L.descCharW)) / L.charW));
        // online, Preset/Accum (Length/Position) show the live structure member in place of the immediate
        const inPlace = r.inPlace && live && v !== undefined;
        return (
          <g key={i}>
            <text className="box-label" x={bx + 6} y={y0 + 10}>
              {r.label}
            </text>
            <text className={inPlace ? 'box-val' : `box-op${r.text === '?' ? ' missing' : ''}`} x={right} y={y0 + 10} textAnchor="end">
              {inPlace ? formatValue(v) : clip(r.text, maxChars)}
            </text>
            {r.live && !r.inPlace && live && (
              <text className="box-val" x={right} y={y0 + 10 + L.valueLineH} textAnchor="end">
                {clip(formatValue(v), maxChars + 4)}
              </text>
            )}
          </g>
        );
      })}
      {box.bits.map((b, i) => {
        const v = live ? live.read(b.path) : undefined;
        const by = top + 4 + i * L.bitRowH;
        const bxx = bx + bw - bitsW + 2;
        return (
          <g key={b.name} className={`bit${v ? ' on' : ''}`}>
            <rect x={bxx} y={by} width={bitsW - 6} height={11} rx={2} />
            <text x={bxx + (bitsW - 6) / 2} y={by + 8.5} textAnchor="middle">
              {b.name}
            </text>
          </g>
        );
      })}
    </g>
  );
}
