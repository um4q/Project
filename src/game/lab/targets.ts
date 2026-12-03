/** Interact targets for panel operators (plain logic, unit tested). */
import type { Bay } from '../../sim/bay';
import type { PanelControl } from '../../sim/types';
import type { InteractTarget } from '../interaction';
import { controlPrompt, nextSelector } from './panelLayout';

/**
 * Target for a pushbutton / E-stop / selector on the bay's panel. Momentary
 * buttons are held while E (or the mouse button) is down; latching buttons and
 * E-stops toggle on each press; selectors step to the next position.
 */
export function operatorTarget(bay: Bay, c: PanelControl): InteractTarget {
  return {
    get label() {
      return controlPrompt(c);
    },
    onPress() {
      if (c.kind === 'selector') bay.machine.setControl(c.id, nextSelector(c));
      else bay.machine.setControl(c.id, 1);
    },
    onRelease() {
      // momentary buttons drop out; latching buttons and E-stops ignore the release
      if (c.kind !== 'selector') bay.machine.setControl(c.id, 0);
    },
  };
}
