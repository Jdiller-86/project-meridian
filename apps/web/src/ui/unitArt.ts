// The front three-quarter view is the clearest portrait for each painted set.
const northFacingPortraits = new Set(['warrior', 'settler']);
export const unitPortrait = (id: string, isArmy = false) =>
  isArmy ? '/assets/armies/portraits/' + id + '.webp'
    : '/assets/units/' + id + '/frames/idle_' + (northFacingPortraits.has(id) ? 'ne' : 'se') + '.png';
