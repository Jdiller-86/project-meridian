// The front three-quarter view is the clearest portrait for each painted set.
const southFacingPortraits = new Set(['swordsman', 'rifleman', 'infantry', 'artillery']);
export const unitPortrait = (id: string, isArmy = false) =>
  isArmy ? '/assets/armies/portraits/' + id + '.webp'
    : '/assets/units/' + id + '/frames/idle_' + (southFacingPortraits.has(id) ? 'se' : 'ne') + '.png';
