import { BUILDINGS_BY_ID, CIVS_BY_ID, TECHS_BY_ID } from '@meridian/content';
import { relation, type GameState, type SimEvent } from '@meridian/sim-core';
import { art, entries, eras, unlocks } from './codexEntries.js';

type Illustration = { src: string; caption?: string };
export interface EventNotice {
  title: string;
  body: string;
  pictures: Illustration[];
  urgent?: boolean;
}

const list = new Intl.ListFormat('en');
function nation(state: GameState, id: string) {
  return CIVS_BY_ID[state.civs.find(civ => civ.id === id)!.templateId]!;
}
function portrait(civ: ReturnType<typeof nation>): Illustration {
  return { src: '/assets/diplomacy/' + civ.id + '.webp', caption: civ.leader + ' · ' + civ.name };
}
export function wartimeOpponents(state: GameState, playerId: string) {
  return state.civs.filter(civ => civ.id !== playerId && civ.templateId !== 'barbarians' &&
    relation(state, playerId, civ.id).status === 'war');
}
export function wartimeSummary(state: GameState): EventNotice[] {
  if (state.winner) return [];
  const player = state.civs.find(civ => civ.isHuman)!;
  const rivals = wartimeOpponents(state, player.id).map(civ => nation(state, civ.id));
  return rivals.length ? [{ title: 'You are at war with ' + list.format(rivals.map(civ => civ.name)),
    body: 'Your units and cities are open to attack.', pictures: rivals.map(portrait), urgent: true }] : [];
}

export function majorEvents(before: GameState, state: GameState, events: SimEvent[]): EventNotice[] {
  const player = state.civs.find(civ => civ.isHuman)!.id;
  const notices: EventNotice[] = [];
  const report = (title: string, body: string, src: string, urgent = false) =>
    notices.push({ title, body, pictures: [{ src }], urgent });
  const rivals = state.civs.filter(civ => civ.id !== player && civ.templateId !== 'barbarians');
  for (const civ of rivals) {
    if (!relation(before, player, civ.id).met && relation(state, player, civ.id).met) {
      const rival = nation(state, civ.id);
      notices.push({ title: 'First contact with ' + rival.name, body: rival.leader + ' can now be reached through Diplomacy.', pictures: [portrait(rival)] });
    }
  }
  const advance = events.find(e => e.type === 'ERA_ADVANCED' && e.civId === player);
  const discoveries = events.filter(e => e.type === 'TECH_UNLOCKED' && e.civId === player);
  const people = events.filter(e => e.type === 'GREAT_PERSON' && e.civId === player);
  for (const event of events) {
    switch (event.type) {
      case 'ERA_ADVANCED': {
        if (event.civId !== player || discoveries.length) break;
        const era = eras[event.era - 1]!;
        report('The ' + era + ' Era begins', 'Your civilization has entered a new era.', art('eras', 'era_' + era.toLowerCase()));
        break;
      }
      case 'TECH_UNLOCKED': {
        if (event.civId !== player) break;
        const tech = TECHS_BY_ID[event.techId]!;
        const names = (unlocks.get(tech.id) ?? []).map(key => entries.get(key)!.name).filter(name => name !== tech.name);
        const era = advance?.type === 'ERA_ADVANCED' && tech.era === advance.era ? eras[advance.era - 1] : undefined;
        const detail = names.length ? list.format(names) + (names.length === 1 ? ' is now available.' : ' are now available.') : 'Your scholars have completed their research.';
        report(era ? 'The ' + era + ' Era begins' : tech.name + ' discovered', (era ? 'You discovered ' + tech.name + '. ' : '') + detail,
          era ? art('eras', 'era_' + era.toLowerCase()) : art('techs', tech.id));
        break;
      }
      case 'GREAT_PERSON':
        if (event === people[0])
          report(people.length === 1 ? 'A Great Person emerges' : people.length + ' Great People emerge',
            'Your civilization gained ' + (people.length === 1 ? 'a cultural milestone.' : people.length + ' cultural milestones.'), '/assets/events/great-person.webp');
        break;
      case 'DIPLOMACY_CHANGED': {
        if ((event.civId !== player && event.targetCivId !== player) || event.action === 'TRADE_DEAL') break;
        const rival = nation(state, event.civId === player ? event.targetCivId : event.civId);
        const war = event.action === 'DECLARE_WAR';
        const alliance = event.action === 'OFFER_ALLIANCE';
        const title = war ? (event.civId === player ? 'You declared war on ' + rival.name : rival.name + ' declared war on you')
          : (alliance ? 'Alliance with ' : 'Peace with ') + rival.name;
        const body = war ? 'Your units and cities are open to attack. Trade agreements with ' + rival.name + ' have ended.'
          : alliance ? 'Your civilizations have entered an alliance.' : 'Hostilities between your civilizations have ended.';
        notices.push({ title, body, pictures: [portrait(rival)], urgent: war });
        break;
      }
      case 'CITY_FLIPPED':
      case 'COMBAT_RESOLVED': {
        const id = event.type === 'CITY_FLIPPED' ? event.cityId : event.capturedCityId;
        if (!id) break;
        const city = state.cities[id];
        const wasYours = before.cities[id]?.ownerCivId === player;
        if (!city || (!wasYours && city.ownerCivId !== player)) break;
        const peaceful = event.type === 'CITY_FLIPPED';
        const title = city.name + (wasYours ? ' lost' : peaceful ? ' joins your civilization' : ' captured');
        report(title, city.name + (peaceful ? ' has pledged allegiance to ' : ' is now under the control of ') +
          (nation(state, city.ownerCivId)?.name ?? 'the Barbarians') + '.', art('actions', 'found_city'), wasYours);
        break;
      }
      case 'CITY_FOUNDED':
        if (state.cities[event.cityId]?.ownerCivId === player)
          report(event.name + ' founded', 'Your settlers have established a new city.', art('actions', 'found_city'));
        break;
      case 'ARMY_FORMED':
        if (state.units[event.armyId]?.ownerCivId === player)
          report('An army takes the field', 'Your units have combined into a single army.', art('actions', 'form_army'));
        break;
      case 'RUINS_EXPLORED':
        if (event.civId === player) report('Ancient ruins explored', 'Your expedition recovered ' + event.reward + '.', '/assets/landmarks/frames/ancient_ruins.png');
        break;
      case 'PRODUCTION_COMPLETED': {
        if (event.kind === 'unit') break;
        const city = state.cities[event.cityId];
        const project = BUILDINGS_BY_ID[event.id];
        if (!city || !project || (project.kind !== 'wonder' && !(project.kind === 'module' && city.ownerCivId === player))) break;
        const builder = city.ownerCivId === player ? city.name : relation(state, player, city.ownerCivId).met ? nation(state, city.ownerCivId).name : 'A distant civilization';
        report(project.name + ' completed', builder + ' completed ' + project.name + '.', '/assets/city-ledger/projects/' + project.id + '.webp');
        break;
      }
      case 'GLOBAL_ALERT': {
        const who = event.civId === player ? 'You' : nation(state, event.civId).name;
        const space = event.project === 'spaceship';
        report(who + (space ? ' launched a spaceship' : ' began the World Bank'),
          (space ? 'The ship is due to arrive on turn ' : 'The bank is due to open on turn ') + event.turn + '.',
          art('icons', 'victory'), event.civId !== player);
        break;
      }
    }
  }
  return notices;
}
