import type { DiplomaticMotive } from '@meridian/sim-core';

// Each message describes what the sending court believed when it made its decision.
const messages: Record<DiplomaticMotive, string> = {
  'lost-cities': 'Their court wants to recover cities founded by its people.',
  'victory-threat': 'Their court sees you as the greater threat in the race for victory.',
  'military-balance': 'Their court believes it has the stronger fighting force.',
  'nearby-frontier': 'Their court considers your nearby frontier within reach.',
  'hostile-relations': 'Their court distrusts your civilization.',
  'other-war': 'Their court believes your forces are committed to another war.',
  'territorial-prize': 'Their court sees a prize in taking your territory.',
  'united-nations': 'Their court seeks control of the United Nations for a cultural victory.',
  'intercept-launch': 'Their court wants to capture your original capital before your spaceship arrives.',
  'tribute-leverage': 'Their court believes its military advantage gives it the leverage to demand payment.',
  'coalition': 'Their court joined a coalition to stop the front-runner.',
};

export function diplomaticMotive(motive?: DiplomaticMotive) {
  return motive && Object.hasOwn(messages, motive) ? messages[motive] : '';
}
