import { BALANCE, BUILDINGS_BY_ID, GOVERNMENTS, GOVERNMENTS_BY_ID, TECHS_BY_ID, type GovernmentPerk } from '@meridian/content';

const PATH_NAMES: Record<GovernmentPerk['path'], string> = {
  domination: 'Domination', tech: 'Spaceflight', economic: 'Economic', cultural: 'Cultural',
};

const nameOf = (id: string) => BUILDINGS_BY_ID[id]?.name ?? id;
const article = (word: string) => (/^[AEIOU]/.test(word) ? 'an ' : 'a ') + word;
const list = (names: string[]) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);

/** Plain-language effects of a government perk, read from the government data. */
export function perkBenefits(perk: GovernmentPerk, kind?: string): string[] {
  const lines: string[] = [];
  if (perk.tallCityBonus) lines.push('+' + perk.tallCityBonus + ' more ' + (kind ?? 'yield') + ' in cities of ' + BALANCE.governments.tallPopulation + '+ population');
  if (perk.goldPercent) lines.push('+' + perk.goldPercent + '% gold from trade in every city');
  if (perk.sciencePercent) lines.push('+' + perk.sciencePercent + '% science in every city');
  if (perk.unitDiscountPercent) lines.push('Units cost ' + perk.unitDiscountPercent + '% less production');
  const discounts = Object.entries(perk.buildingDiscountPercent ?? {});
  for (const percent of new Set(discounts.map(([, p]) => p)))
    lines.push(list(discounts.filter(([, p]) => p === percent).map(([id]) => nameOf(id))) + ' cost ' + percent + '% less');
  for (const [id, turns] of Object.entries(perk.programRestReduction ?? {}))
    lines.push('The ' + nameOf(id) + ' rests ' + turns + ' fewer turn' + (turns === 1 ? '' : 's') + ' between performances');
  return lines;
}

export const perkPath = (perk: GovernmentPerk) => PATH_NAMES[perk.path];

/** One sentence naming the victory path a government suits and what its perk does. */
export function perkSummary(perk: GovernmentPerk, kind?: string): string {
  return 'Suits ' + article(perkPath(perk)) + ' victory: ' + perkBenefits(perk, kind).join('; ') + '.';
}

/** Tradition and reform status of the government in power, for the Technology Tree and the Victory screen. */
export function governmentStanding(state: { turn: number }, civ: { governmentId?: string; governmentSince?: number }): string {
  const government = civ.governmentId ? GOVERNMENTS_BY_ID[civ.governmentId] : undefined;
  if (!government || civ.governmentSince === undefined) return '';
  const { traditionTurns, traditionBonus, reformTurns } = BALANCE.governments;
  const held = state.turn - civ.governmentSince;
  const parts = [held >= traditionTurns ? 'Tradition +' + traditionBonus + ' ' + government.yieldType :
    'Tradition in ' + (traditionTurns - held) + ' turn' + (traditionTurns - held === 1 ? '' : 's')];
  if (held < reformTurns) parts.push('reforms settle in ' + (reformTurns - held) + ' turn' + (reformTurns - held === 1 ? '' : 's'));
  return parts.join(' · ');
}

type Achievement = (typeof BALANCE)['culture']['achievements'][number];

/** What a cultural achievement asks for, from the balance data. */
export function achievementText(a: Achievement): string {
  if (a.kind === 'wondersInCity') return 'Hold ' + a.count + ' wonders in one city';
  if (a.kind === 'festivals') return 'Hold the ' + nameOf('arts_festival') + ' ' + a.count + ' times';
  return 'Build ' + article(nameOf(a.building!)) + ' in ' + a.count + ' cities';
}

/** The newest government the civilization can adopt whose perk suits the path, or the first one it could research. */
export function suitedGovernment(civ: { unlockedTechs: string[] }, path: string) {
  const suited = GOVERNMENTS.filter(g => g.perk?.path === path);
  const open = suited.filter(g => civ.unlockedTechs.includes(g.civic)).sort((a, b) => b.era - a.era)[0];
  return { open, next: open ? undefined : suited.sort((a, b) => a.era - b.era)[0] };
}

/** One line for the Victory screen: whether the government in power speeds the path on view, and which one would. */
export function governmentLine(civ: { governmentId?: string; unlockedTechs: string[] }, path: string): string {
  const current = civ.governmentId ? GOVERNMENTS_BY_ID[civ.governmentId] : undefined;
  if (current?.perk?.path === path) return 'Government · ' + current.name + ' speeds this path: ' + perkBenefits(current.perk, current.yieldType).join('; ') + '.';
  const { open, next } = suitedGovernment(civ, path);
  if (open) return 'Government · ' + open.name + ' would speed this path: ' + perkBenefits(open.perk!, open.yieldType).join('; ') + '.';
  if (next) return 'Government · Research ' + TECHS_BY_ID[next.civic]!.name + ' to unlock ' + next.name + ', which speeds this path.';
  return '';
}
