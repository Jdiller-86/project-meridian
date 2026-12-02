import { UNITS_BY_ID } from '@meridian/content';

export const unitArtId = (id: string) => UNITS_BY_ID[id]?.refitOf ?? id;

// The front three-quarter view is the clearest portrait for each painted set.
export function unitPortrait(typeId: string, isArmy = false) {
  const id = unitArtId(typeId);
  return isArmy ? '/assets/armies/portraits/' + id + '.webp'
    : '/assets/units/' + id + '/frames/idle_se.png';
}
