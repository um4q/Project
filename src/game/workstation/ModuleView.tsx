/**
 * Module Properties (read-only in this version): catalog, slot, description,
 * and the points / channels with their alias tags and live field values.
 */
import { catalogEntry, scaleToEngineering } from '../../plc';
import { aliasNameFor, formatValue } from './operandInfo';
import type { WsApi } from './wsTypes';

export function ModuleView({ api, slot }: { api: WsApi; slot: number }) {
  const { bay } = api;
  const p = bay.project;
  const m = p.modules?.find((x) => x.slot === slot);
  if (!m) return <div className="ws-empty-pane">No module in slot {slot}.</div>;
  const entry = catalogEntry(m.catalog);
  const io = bay.controller.io;
  const f = io.slot(slot);
  const desc = (path: string) => {
    const name = aliasNameFor(p, path);
    const t = name ? p.tags?.find((x) => x.name === name) : undefined;
    return { name, description: t?.description };
  };

  let rows: React.ReactNode[] = [];
  if (entry && (entry.kind === 'DI' || entry.kind === 'DO')) {
    const word = !f ? 0 : entry.kind === 'DI' ? f.inputs : f.outputs;
    rows = Array.from({ length: entry.size }, (_, i) => {
      const path = `Local:${slot}:${entry.kind === 'DI' ? 'I' : 'O'}.Data.${i}`;
      const d = desc(path);
      const on = ((word >>> i) & 1) === 1;
      return (
        <tr key={i}>
          <td className="center">{i}</td>
          <td>
            <span className={`ws-led ${on ? 'on' : ''} ${entry.kind === 'DI' ? 'in' : 'out'}`} />
          </td>
          <td className="mono">{path}</td>
          <td className="name">{d.name ?? <span className="ws-dim">spare</span>}</td>
          <td className="ws-dim">{d.description}</td>
        </tr>
      );
    });
  } else if (entry) {
    rows = Array.from({ length: entry.size }, (_, ch) => {
      const cfg = io.channelConfig(slot, ch) ?? m.channels?.[ch];
      const path = `Local:${slot}:${entry.kind === 'AI' ? 'I' : 'O'}.Ch${ch}Data`;
      const d = desc(path);
      const sig = !f ? 0 : entry.kind === 'AI' ? f.analogIn[ch] ?? 0 : f.analogOut[ch] ?? 0;
      const eng = cfg ? scaleToEngineering(cfg, sig).value : undefined;
      const unit = cfg?.range === '4-20mA' ? 'mA' : 'V';
      return (
        <tr key={ch}>
          <td className="center">{ch}</td>
          <td className="mono">
            {sig.toFixed(2)} {unit}
          </td>
          <td className="mono">{path}</td>
          <td className="name">{d.name ?? <span className="ws-dim">spare</span>}</td>
          <td className="ws-dim">
            {cfg ? `${cfg.range}, ${cfg.lowEng}..${cfg.highEng} ${cfg.units ?? ''}` : ''}
            {eng !== undefined && <b className="ws-val"> = {formatValue(Math.round(eng * 1000) / 1000)}</b>}
          </td>
        </tr>
      );
    });
  }

  return (
    <div className="ws-tags">
      <div className="ws-ladder-bar">
        <span className="ws-bar-title">
          Module Properties - Slot {slot}: {m.catalog}
        </span>
        <span className="ws-hint">{entry?.description}</span>
      </div>
      <div className="ws-tag-scroll">
        <div className="ws-module-props">
          <div>
            <b>Name / description:</b> {m.name ?? ''} {m.description}
          </div>
          <div>
            <b>Tags:</b> <code>Local:{slot}:I</code>
            {entry?.outputType && (
              <>
                , <code>Local:{slot}:O</code>
              </>
            )}{' '}
            <span className="ws-dim">(alias tags in Controller Tags point at these points)</span>
          </div>
        </div>
        <table className="ws-table">
          <thead>
            <tr>
              <th style={{ width: 40 }}>{entry && (entry.kind === 'DI' || entry.kind === 'DO') ? 'Point' : 'Ch'}</th>
              <th style={{ width: 80 }}>{entry && (entry.kind === 'DI' || entry.kind === 'DO') ? 'State' : 'Signal'}</th>
              <th style={{ width: 170 }}>Address</th>
              <th style={{ width: 170 }}>Alias tag</th>
              <th>{entry && (entry.kind === 'DI' || entry.kind === 'DO') ? 'Description' : 'Range / scaling'}</th>
            </tr>
          </thead>
          <tbody>{rows}</tbody>
        </table>
      </div>
    </div>
  );
}
