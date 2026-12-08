import { BALANCE, BUILDINGS_BY_ID, CIVS_BY_ID, GOVERNMENTS_BY_ID, TECHS_BY_ID, UNITS_BY_ID } from '@meridian/content';
import { achievementText, perkPath } from './perks.js';
import { assessPeace, capitalsRequired, CULTURAL_TARGET, getTileVisibility, greatPersonThreshold, isEliminated, isPlayerSeat, offerBlock, originalCapitalIds, relation, unitUpgradeRoster, type GameState, type SimEvent } from '@meridian/sim-core';
import { art, entries, eraBonus, eras, unlocks } from './codexEntries.js';
import { aimName, aimTerms } from './warTerms.js';
import { diplomaticMotive } from './diplomaticMotive.js';
import { combatGround } from './combatGround.js';
import type { Path } from './victoryPaths.js';

type Illustration = { src: string; caption?: string; key?: string };
export interface EventNotice {
  title: string;
  body: string;
  pictures: Illustration[];
  urgent?: boolean;
  journalOnlyBetweenTurns?: boolean;
  reveal?: 'Technology completed' | 'Civic completed' | 'Civilization discovered' | 'Expedition report';
  rewards?: { label: 'Unlocks' | 'Leads to' | 'Reward'; items: { key: string; name: string; image: string }[] };
}

const list = new Intl.ListFormat('en');
function nation(state: GameState, id: string) {
  return CIVS_BY_ID[state.civs.find(civ => civ.id === id)!.templateId]!;
}
function portrait(civ: ReturnType<typeof nation>): Illustration {
  return { src: '/assets/diplomacy/' + civ.id + '.webp', caption: civ.leader + ' · ' + civ.name, key: 'civs/' + civ.id };
}
export function wartimeOpponents(state: GameState, playerId: string) {
  return state.civs.filter(civ => civ.id !== playerId && civ.templateId !== 'barbarians' &&
    !isEliminated(state, civ) && relation(state, playerId, civ.id).status === 'war');
}
export function wartimeSummary(state: GameState): EventNotice[] {
  if (state.winner) return [];
  const player = state.civs.find(civ => civ.isHuman)!;
  if (isEliminated(state, player)) return [];
  const opponents = wartimeOpponents(state,player.id);
  const rivals = opponents.map(civ => nation(state,civ.id));
  const aims = opponents.flatMap(civ => {
    const pair = relation(state,player.id,civ.id);
    if (!pair.warAim || !pair.aggressor) return [];
    const prefix = opponents.length > 1 ? nation(state,civ.id).name + ' · ' : 'Stated war aim: ';
    return [prefix + aimTerms(state,pair.warAim,nation(state,pair.aggressor).name,true)];
  });
  return rivals.length ? [{ title: 'You are at war with ' + list.format(rivals.map(civ => civ.name)),
    body: ['Your units and cities are open to attack.', ...aims].join(' '), pictures: rivals.map(portrait), urgent: true }] : [];
}

export function majorEvents(before: GameState, state: GameState, events: SimEvent[]) {
  const human = state.civs.find(civ => civ.isHuman)!;
  const player = human.id;
  type VictoryNews = { historyOnly?:true; victoryPath?:Path; coversStages?:string[] };
  const notices: (EventNotice & VictoryNews & { civIds: string[]; diplomatic?: true; dispatchFrom?: string })[] = [];
  const report = (title: string, body: string, src: string, urgent = false, civIds = [player], journalOnlyBetweenTurns = false, news:VictoryNews = {}) =>
    notices.push({ title, body, pictures: [{ src }], urgent, civIds, journalOnlyBetweenTurns, ...news });
  for (const offer of before.pendingOffers ?? []) {
    if (!offer.settleAim || !offer.aim || ![offer.fromCivId,offer.toCivId].includes(player) ||
        state.pendingOffers?.some(next => next.id === offer.id) ||
        events.some(e => e.type === 'DIPLOMACY_OFFER_RESOLVED' && e.offerId === offer.id)) continue;
    const other = offer.fromCivId === player ? offer.toCivId : offer.fromCivId;
    if (relation(state,player,other).status !== 'war') continue;
    const reason = offer.expiresTurn < state.turn ? 'The response deadline passed.' : offerBlock(state,offer);
    if (reason) notices.push({title:'Peace proposal lapsed', body:aimName(before,offer.aim) + ' · ' + reason +
      ' Open the court to review the current peace terms.', pictures:[portrait(nation(state,other))],
      civIds:[player,other],diplomatic:true,historyOnly:true});
  }
  const rivals = state.civs.filter(civ => civ.id !== player && civ.templateId !== 'barbarians');
  for (const civ of rivals) {
    if (!relation(before, player, civ.id).met && relation(state, player, civ.id).met) {
      const rival = nation(state, civ.id);
      notices.push({ reveal: 'Civilization discovered', title: 'First contact with ' + rival.name, body: rival.leader + ' can now be reached through Diplomacy.', pictures: [portrait(rival)], civIds: [player, civ.id] });
    }
  }
  const advance = events.find(e => e.type === 'ERA_ADVANCED' && e.civId === player);
  const discoveries = events.filter(e => e.type === 'TECH_UNLOCKED' && e.civId === player);
  const people = events.filter(e => e.type === 'GREAT_PERSON').filter(e => e.civId === player);
  const earned = people.reduce((total, e) => total + (e.count ?? 1), 0);
  const stages = events.flatMap(e => e.type === 'VICTORY_STAGES_EARNED' && e.civId === player ? e.stageIds : []);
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
        const unlocked = unlocks.get(tech.id) ?? [];
        const leadsTo = Object.values(TECHS_BY_ID).filter(next => next.prerequisites.includes(tech.id));
        const keys = unlocked.length ? unlocked : leadsTo.map(next => 'techs/' + next.id);
        const era = eras[tech.era - 1]!;
        const civ = nation(state, player);
        const refits = unitUpgradeRoster(state,player).filter(row => row.target.unlockTech === tech.id);
        const refitTypes = new Set(refits.map(({unit,target}) => UNITS_BY_ID[unit.typeId]!.name + ' → ' + target.name));
        const upgrade = refits.length ? refits.length + (refits.length === 1 ? ' unit can' : ' units can') +
          ' now upgrade (' + list.format([...refitTypes]) + '). Open Unit upgrades on the map for locations and gold costs.' : '';
        const entersEra = advance?.type === 'ERA_ADVANCED' && tech.era === advance.era;
        notices.push({
          civIds: [player], reveal: tech.kind === 'civic' ? 'Civic completed' : 'Technology completed',
          title: tech.name + (tech.kind === 'civic' ? ' researched' : ' discovered'),
          body: [tech.description, upgrade, tech.governments ? (tech.governments.length === 4 ? 'Four' : 'Three') + ' governments are now available. Choose a form for your cities when your turn begins.' : '',
            entersEra ? civ.name + ' enters the ' + era + ' Era. ' + eraBonus(civ, era) : ''].filter(Boolean).join(' '),
          pictures: [{ src: art('techs', tech.id), key: 'techs/' + tech.id }],
          rewards: { label: unlocked.length ? 'Unlocks' : 'Leads to', items: keys.map(key => {
            const { name, image } = entries.get(key)!;
            return { key, name, image };
          }) },
        });
        break;
      }
      case 'GREAT_PERSON':
        if (event === people[0]) {
          const nextThreshold = greatPersonThreshold(human);
          report(earned === 1 ? 'A Great Person emerges' : earned + ' Great People emerge',
            'Culture from your cities inspired ' + (earned === 1 ? 'a Great Person, awarding a cultural milestone automatically (not a map unit).' : earned + ' Great People, awarding ' + earned + ' cultural milestones automatically (not map units).') +
            (state.conquestOnly ? '' : ' You have ' + human.culturalMilestones + ' milestones. Cultural victory requires ' +
              CULTURAL_TARGET + ' and control of the United Nations. Next Great Person at ' + nextThreshold + ' empire culture.'), '/assets/events/great-person.webp',
              false,[player],false,{historyOnly:true,coversStages:['first_milestone','five_milestones','twelve_milestones'],
                ...(stages.includes('twelve_milestones') && {victoryPath:'cultural'})});
        }
        break;
      case 'GOVERNMENT_TRADITION': {
        if (event.civId !== player) break;
        const government = GOVERNMENTS_BY_ID[event.governmentId]!;
        report('Tradition: ' + government.name, BALANCE.governments.traditionTurns + ' turns under ' + government.name + ' have made it a tradition. Every city now gains +' +
          BALANCE.governments.traditionBonus + ' more ' + government.yieldType + ' each turn while it stays in power.', '/assets/events/chronicle.webp');
        break;
      }
      case 'GOVERNMENT_ADOPTED': {
        // A met rival's new government shows which victory it is chasing.
        const government = GOVERNMENTS_BY_ID[event.governmentId];
        if (event.civId !== player && government?.perk && relation(state, player, event.civId).met) {
          const rival = nation(state, event.civId);
          notices.push({ title: rival.name + ' adopts ' + government.name,
            body: rival.leader + ' has adopted ' + government.name + ', a government that suits ' +
              (/^[AEIOU]/.test(perkPath(government.perk)) ? 'an ' : 'a ') + perkPath(government.perk) + ' victory. Watch their progress on the Victory screen.',
            pictures: [portrait(rival)], diplomatic: true, civIds: [player, event.civId], journalOnlyBetweenTurns: true });
        }
        break;
      }
      case 'CULTURAL_ACHIEVEMENT': {
        const achievement = BALANCE.culture.achievements.find(a => a.id === event.achievementId)!;
        const bonus = event.first ? ' You were the first civilization in the world to achieve it.' : '';
        if (event.civId === player) report(achievement.name + ' achieved', 'Goal met: ' + achievementText(achievement) + '. You earned ' + event.milestones + ' cultural milestone' +
          (event.milestones === 1 ? '' : 's') + '.' + bonus + (state.conquestOnly ? '' : ' You have ' + human.culturalMilestones + ' of ' + CULTURAL_TARGET + '.'),
          '/assets/events/great-person.webp');
        else if (event.first && relation(state, player, event.civId).met) {
          const rival = nation(state, event.civId);
          notices.push({ title: rival.name + ' completes the ' + achievement.name,
            body: rival.name + ' is the first civilization to achieve it (' + achievementText(achievement) + ') and gains ' + event.milestones +
              ' cultural milestones. Others who follow earn ' + BALANCE.culture.achievementMilestones + '.',
            pictures: [portrait(rival)], civIds: [player, event.civId], journalOnlyBetweenTurns: true });
        }
        break;
      }
      case 'RIVALS_ALARMED': {
        if (event.civId !== player) break;
        const watchers = event.rivalIds.map(id => nation(state, id));
        notices.push({ title: list.format(watchers.map(civ => civ.name)) + (watchers.length === 1 ? ' sees' : ' see') + ' you nearing victory',
          body: 'Your ' + list.format(event.triggers) + ' alarmed ' + (watchers.length === 1 ? 'a rival court' : 'rival courts') +
            '. They will now go to war more readily, and may denounce you first. Garrison your capital and keep allies close.',
          pictures: watchers.map(portrait), urgent: true, diplomatic: true, civIds: [player, ...event.rivalIds] });
        break;
      }
      case 'DIPLOMACY_CHANGED': {
        if ((event.civId !== player && event.targetCivId !== player) || event.action === 'TRADE_DEAL') break;
        const rival = nation(state, event.civId === player ? event.targetCivId : event.civId);
        if (event.action === 'SEND_DELEGATION' || event.action === 'DEMAND_TRIBUTE') break; // Chronicle entries.
        const motive = event.targetCivId === player ? diplomaticMotive(event.motive) : '';
        const withMotive = (body: string) => motive ? body + ' ' + motive : body;
        if (event.action === 'CANCEL_ALLIANCE') {
          notices.push({ title: 'Alliance with ' + rival.name + ' dissolved', diplomatic: true, pictures: [portrait(rival)],
            body: withMotive((event.civId === player ? 'You ended' : rival.leader + ' ended') + ' the alliance. Your courts remain at peace.'),
            ...(event.targetCivId === player && {dispatchFrom:event.civId}),
            urgent: event.civId !== player, civIds: [event.civId, event.targetCivId] });
          break;
        }
        if (event.action === 'DECLARE_FRIENDSHIP' || event.action === 'DENOUNCE') {
          const friendly = event.action === 'DECLARE_FRIENDSHIP';
          const title = friendly ? 'Friendship with ' + rival.name :
            event.civId === player ? 'You denounced ' + rival.name : rival.name + ' denounced you';
          const pair = relation(state, player, event.civId === player ? event.targetCivId : event.civId);
          const body = friendly ? 'Both courts share city locations and pledge peace until turn ' + pair.friendshipUntil + '.' :
            'Opinion falls by 4. New pacts are blocked until turn ' + pair.denouncedUntil + '.';
          notices.push({title, body:withMotive(body), diplomatic:true, journalOnlyBetweenTurns:true,
            historyOnly:event.civId !== player ? true : undefined,
            pictures:[portrait(rival)], civIds:[event.civId, event.targetCivId]});
          break;
        }
        const war = event.action === 'DECLARE_WAR';
        const alliance = event.action === 'OFFER_ALLIANCE';
        const title = war ? (event.civId === player ? 'You declared war on ' + rival.name : rival.name + ' declared war on you')
          : (alliance ? 'Alliance with ' : 'Peace with ') + rival.name;
        const body = war ? 'Your units and cities are open to attack. Trade agreements with ' + rival.name + ' have ended.'
          : alliance ? 'Your alliance shares every city location on the map.' : 'Hostilities have ended. Your peace treaty shares every city location.';
        const claimant = war ? event.civId : relation(before,event.civId,event.targetCivId).aggressor;
        const terms = event.aim && claimant && (war || event.settleAim)
          ? ' ' + (war ? 'Stated war aim: ' : 'Settlement: ') + aimTerms(state,event.aim,nation(state,claimant).name,war) : '';
        notices.push({ title, body:withMotive(body + terms), diplomatic:true, pictures: [portrait(rival)], urgent: war,
          ...(war && event.targetCivId === player && {dispatchFrom:event.civId}), civIds: [event.civId, event.targetCivId] });
        break;
      }
      case 'CIV_ELIMINATED': {
        if (event.civId === player || !relation(state, player, event.civId).met) break;
        const rival = nation(state, event.civId);
        notices.push({ title: rival.name + ' eliminated', body: rival.name + ' is out of the campaign.', journalOnlyBetweenTurns:true, pictures: [portrait(rival)], civIds: [event.civId] });
        break;
      }
      case 'CITY_FLIPPED':
      case 'COMBAT_RESOLVED': {
        const id = event.type === 'CITY_FLIPPED' ? event.cityId : event.capturedCityId;
        if (!id) break;
        const city = state.cities[id];
        const previousOwner = event.type === 'CITY_FLIPPED' ? event.from : before.cities[id]?.ownerCivId;
        const wasYours = previousOwner === player;
        if (!city) break;
        const hasUN = !state.scenarioId && !state.conquestOnly && city.wonders?.includes('united_nations');
        if (!wasYours && city.ownerCivId !== player) {
          const newCourt = state.civs.find(c=>c.id === city.ownerCivId && c.templateId !== 'barbarians');
          if (hasUN && previousOwner && previousOwner !== city.ownerCivId && newCourt &&
              getTileVisibility(human,city.pos.x,city.pos.y,state.map.width) === 'VISIBLE' &&
              relation(state,player,city.ownerCivId).met) {
            const owner = CIVS_BY_ID[newCourt.templateId]!.name;
            report(owner + ' took the United Nations',owner + ' now controls the United Nations in ' + city.name + '.',
              '/assets/city-ledger/projects/united_nations.webp',false,[city.ownerCivId],false,{historyOnly:true,victoryPath:'cultural'});
          }
          break;
        }
        const peaceful = event.type === 'CITY_FLIPPED';
        const title = city.name + (wasYours ? ' lost' : peaceful ? ' joins your civilization' : ' captured');
        const standing = state.conquestOnly
          ? (() => {
              const all = Object.values(state.cities);
              const owned = all.filter(c => c.ownerCivId === player).length;
              return ' You hold ' + owned + ' of ' + all.length + ' cities. Total conquest requires every city on the map.';
            })()
          : (() => {
              const capitals = originalCapitalIds(state);
              const owned = capitals.filter(id => state.cities[id]?.ownerCivId === player).length;
              const needed = capitalsRequired(capitals.length);
              return ' You hold ' + owned + ' of ' + capitals.length + ' original capitals. Domination requires ' +
                (needed < capitals.length ? needed + ' of them' : 'every original capital') + '; ordinary towns do not block it.';
            })();
        report(title, city.name + (peaceful ? ' has pledged allegiance to ' : ' is now under the control of ') +
          (nation(state, city.ownerCivId)?.name ?? 'the Barbarians') + '.' +
          (event.type === 'COMBAT_RESOLVED' ? ' ' + combatGround(event.terrain).summary : '') + standing +
          (hasUN ? ' Control of the United Nations changed with the city.' : ''), '/assets/events/city-allegiance.webp', wasYours,
          [previousOwner ?? player, city.ownerCivId],false,hasUN ?
            {victoryPath:'cultural',coversStages:city.ownerCivId === player ? ['international'] : []} : {});
        break;
      }
      case 'CITY_FOUNDED':
        if (state.cities[event.cityId]?.ownerCivId === player && !events.some(e =>
          e.type === 'SITE_DISCOVERED' && e.site === 'camp' && e.pos.x === event.pos.x && e.pos.y === event.pos.y))
          report(event.name + ' founded', state.cities[event.cityId]!.isCapital ?
            'Choose what your capital will build and which discovery your people will research. Both advance as you end turns.' :
            'Your settlers have established a new city.', art('actions', 'found_city'), false, [player], false, {historyOnly:true});
        break;
      case 'ARMY_FORMED':
        if (state.units[event.armyId]?.ownerCivId === player)
          report('An army takes the field', 'Your units have combined into a single army.', art('actions', 'form_army'));
        break;
      case 'SITE_DISCOVERED': {
        if (event.civId !== player) break;
        const { site, reward, pos } = event;
        const entry = entries.get('sites/' + site)!;
        const title = { camp: 'Barbarian camp cleared', village: 'Village visited', ruins: 'Ancient ruins explored' }[site];
        const finding = site === 'camp'
          ? reward.kind === 'settlement' ? 'The camp joined your civilization' :
            reward.kind === 'gold' ? 'Your expedition secured the camp treasury' : 'Your expedition recovered research notes'
          : site === 'village'
          ? (reward.kind === 'gold' ? 'The villagers shared their trading profits' : 'The village elders shared their knowledge')
          : (reward.kind === 'gold' ? 'Your explorers uncovered a cache of coins' : 'Your explorers recovered a collection of ancient writings');
        let body = finding + ' at (' + pos.x + ',\u00a0' + pos.y + ').';
        if (reward.kind === 'science' && !state.civs.find(c => c.id === player)!.activeTechId)
          body += ' The science is saved for your next research choice.';
        const item = reward.kind === 'settlement'
          ? { key: 'mechanics/growth', name: 'New city · ' + reward.name, image: art('actions', 'found_city') }
          : reward.kind === 'insight'
          ? { key: 'techs/' + reward.techId, name: TECHS_BY_ID[reward.techId]!.name + ' insight · ' + reward.amount + ' science saved', image: art('techs', reward.techId) }
          : { key: reward.kind === 'gold' ? 'mechanics/treasury' : 'mechanics/research',
            name: '+' + reward.amount + ' ' + reward.kind, image: art('icons', reward.kind) };
        const items = [item];
        if (event.goldBounty) items.unshift({
          key: 'mechanics/treasury', name: '+' + event.goldBounty + ' gold', image: art('icons', 'gold'),
        });
        notices.push({ title, body, civIds: [player], reveal: 'Expedition report', pictures: [{ src: entry.image, key: entry.key }],
          rewards: { label: 'Reward', items } });
        break;
      }
      case 'PRODUCTION_COMPLETED': {
        if (event.kind === 'unit') break;
        const city = state.cities[event.cityId];
        const project = BUILDINGS_BY_ID[event.id];
        if (!city || !project || (project.kind !== 'wonder' && !(project.kind === 'module' && city.ownerCivId === player))) break;
        const builder = city.ownerCivId === player ? city.name : relation(state, player, city.ownerCivId).met ? nation(state, city.ownerCivId).name : 'A distant civilization';
        const own = city.ownerCivId === player;
        const was = before.civs.find(c=>c.id === player)!;
        const firstModule = project.kind === 'module' && own && !was.spaceshipModules.length && !was.victoryStages?.includes('first_module') &&
          !notices.some(n=>n.coversStages?.includes('first_module'));
        const path = project.id === 'united_nations' ? 'cultural' : project.id === 'world_bank' ? 'economic' :
          project.id === 'apollo_program' || firstModule ? 'tech' : undefined;
        report(project.name + ' completed', builder + ' completed ' + project.name + '.', '/assets/city-ledger/projects/' + project.id + '.webp',
          false, [city.ownerCivId], !own, {
            ...(path && {victoryPath:path}), ...((path || project.kind === 'module') && {historyOnly:true}),
            ...(own && project.id === 'apollo_program' && {coversStages:['apollo']}),
            ...(own && project.id === 'united_nations' && {coversStages:['international']}),
            ...(firstModule && {coversStages:['first_module']}),
          });
        break;
      }
      case 'DIPLOMACY_OFFER_RECEIVED': {
        if (event.offer.toCivId !== player) break;
        const rival = nation(state, event.offer.fromCivId);
        const kindLabel =
          event.offer.kind === 'peace'
            ? 'peace'
            : event.offer.kind === 'alliance'
              ? 'alliance'
              : event.offer.kind === 'friendship'
                ? 'friendship'
                : event.offer.kind === 'tribute'
                  ? 'tribute'
                  : 'trade';
        const demand = event.offer.kind === 'tribute';
        notices.push({
          title: demand ? rival.name + ' demands ' + event.offer.terms!.request.gold + ' gold' : rival.name + ' sent a ' + kindLabel + ' proposal',
          body: demand ? [diplomaticMotive(event.offer.motive), 'Respond in Diplomacy by the end of turn ' + event.offer.expiresTurn + '. Refusal will be remembered.'].filter(Boolean).join(' ')
            : rival.leader + (event.offer.settleAim && event.offer.aim ? ' proposes peace over ' + aimName(state,event.offer.aim) + '. Review the terms in Diplomacy' : ' awaits your response in Diplomacy') +
              ' (expires turn ' + event.offer.expiresTurn + ').',
          urgent: demand,
          ...(!demand && {historyOnly:true}),
          pictures: [portrait(rival)],
          civIds: [player, event.offer.fromCivId],
          diplomatic: true,
        });
        break;
      }
      case 'ALLY_JOINED_WAR': {
        if (![event.civId, event.targetCivId, event.allyOfCivId].includes(player)) break;
        const ally = nation(state, event.civId), foe = nation(state, event.targetCivId), friend = nation(state, event.allyOfCivId);
        const title = event.civId === player ? 'You honour your alliance with ' + friend.name :
          event.targetCivId === player ? ally.name + ' joins the war against you' : ally.name + ' comes to your defence';
        const body = event.civId === player
          ? foe.name + ' attacked your ally. Your defensive pact puts you at war with ' + foe.name + '.'
          : event.targetCivId === player ? ally.name + ' is allied with ' + friend.name + ' and declares war under their defensive pact.'
          : ally.name + ' honours its alliance and declares war on ' + foe.name + '.';
        notices.push({ title, body, diplomatic: true, urgent: event.allyOfCivId !== player, pictures: [portrait(event.civId === player ? foe : ally)],
          dispatchFrom: event.civId === player ? event.allyOfCivId : event.civId,
          civIds: [event.civId, event.targetCivId, event.allyOfCivId] });
        break;
      }
      case 'TRIBUTE_RESOLVED': {
        if (event.civId !== player && event.targetCivId !== player) break;
        const rival = nation(state, event.civId === player ? event.targetCivId : event.civId);
        const title = event.civId === player ? (event.paid ? rival.name + ' pays tribute' : rival.name + ' refuses tribute')
          : event.paid ? 'Tribute paid to ' + rival.name : 'You refused ' + rival.name + '’s demand';
        const body = event.civId === player
          ? (event.paid ? 'Their court sent ' + event.gold + ' gold.' : 'Their court refused your demand.')
          : event.paid ? 'You paid ' + event.gold + ' gold. ' + rival.leader + ' is satisfied, for now.' : rival.leader + ' will remember this refusal.';
        notices.push({ title, body, diplomatic: true, urgent: event.targetCivId === player && !event.paid, pictures: [portrait(rival)],
          civIds: [event.civId, event.targetCivId] });
        break;
      }
      case 'WONDER_LOST': {
        const city = state.cities[event.cityId];
        if (city?.ownerCivId !== player) break;
        const wonder = BUILDINGS_BY_ID[event.wonderId]!;
        report(wonder.name + ' lost', 'Another civilization finished ' + wonder.name + ' first. ' + city.name + ' keeps its ' +
          event.progress + ' production toward the next order in its queue.', '/assets/city-ledger/projects/' + wonder.id + '.webp', true);
        break;
      }
      case 'BUILDING_SOLD': {
        const city = state.cities[event.cityId];
        if (city?.ownerCivId !== player) break;
        report(BUILDINGS_BY_ID[event.buildingId]!.name + ' sold', 'The treasury could not pay upkeep, so ' + city.name + ' sold its ' +
          BUILDINGS_BY_ID[event.buildingId]!.name + '. Raise income or trim buildings to stop further sales.', '/assets/events/chronicle.webp', true);
        break;
      }
      case 'SPACESHIP_GROUNDED': {
        const known = event.civId === player || relation(state,player,event.civId).met;
        // Every court could already see the launched ship's deadline.
        if (!known && before.civs.find(c=>c.id === event.civId)?.arrivalTurn === undefined) break;
        const who = event.civId === player ? 'Your' : known ? nation(state,event.civId).name + '’s' : 'A distant civilization’s';
        const knowsAttacker = event.byCivId === player || (known && relation(state,player,event.byCivId).met);
        const attacker = event.byCivId === player ? 'Your forces' : knowsAttacker
          ? nation(state,event.byCivId)?.name ?? 'An enemy' : 'An unidentified force';
        report(who + ' spaceship cannot land', attacker +
          ' took the capital while the ship was in flight. It stays in orbit and lands once its owner holds that capital again.',
          '/assets/events/defeat.webp', event.civId === player, knowsAttacker ? [event.civId,event.byCivId] : [event.civId],
          false,{historyOnly:true,victoryPath:'tech'});
        break;
      }
      case 'CAPITAL_MOVED': {
        if (event.civId !== player) break;
        const city = state.cities[event.cityId];
        if (!city?.isCapital || city.ownerCivId !== player) break;
        const original = state.cities['city_' + human.templateId + '_1'];
        const displaced = original && original.ownerCivId !== player;
        const rebuilding = displaced ? ' Open ' + city.name + ' in Cities to reinforce your new capital.' : '';
        const launch = displaced && !state.scenarioId && !state.conquestOnly &&
          (human.unlockedTechs.includes('rocketry') || human.spaceshipModules.length)
          ? ' Recover ' + original.name + ' to launch a spaceship.' : '';
        let peace = '';
        if (displaced && relation(state, player, original.ownerCivId).status === 'war') {
          const rival = state.civs.find(c => c.id === original.ownerCivId)!;
          if (rival.templateId !== 'barbarians' && !isPlayerSeat(state,rival)) {
            const terms = assessPeace(state, rival.id, player);
            if (terms.accept || (terms.price > 0 && terms.price <= human.gold)) {
              const price = terms.accept ? 'without payment' : 'for ' + terms.price + ' gold';
              peace = ' ' + nation(state,rival.id).name + ' will currently sign peace ' + price + ' in Diplomacy.';
            }
          }
        }
        report('The palace moves to ' + city.name, city.name + ' is your capital. Its loyalty is secure.' + rebuilding + peace + launch,
          '/assets/events/city-allegiance.webp');
        break;
      }
      case 'GLOBAL_ALERT': {
        const who = event.civId === player ? 'You' : relation(state, player, event.civId).met ? nation(state, event.civId).name : 'A distant civilization';
        const targetName = event.targetCivId
          ? (event.targetCivId === player ? 'your capital' : nation(state, event.targetCivId).name + '’s capital')
          : 'a rival capital';
        const title = event.project === 'spaceship'
          ? who + ' launched a spaceship'
          : event.project === 'world_bank'
            ? who + ' chartered a World Bank'
            : event.project === 'world_bank_branch'
              ? who + ' began a World Bank branch in ' + targetName
              : who + ' convened the UN Assembly';
        const body = event.project === 'spaceship'
          ? 'The ship is due to arrive on turn ' + event.turn + '.'
          : event.project === 'world_bank'
            ? 'They can now open World Bank branches in rival capitals.'
            : event.project === 'world_bank_branch'
              ? 'The branch is due to open on turn ' + event.turn + '.'
              : 'The cultural vote ratifies on turn ' + event.turn + '.';
        const path = event.project === 'spaceship' ? 'tech' : (event.project === 'world_bank' || event.project === 'world_bank_branch') ? 'economic' : 'cultural';
        report(title, body, art('icons', 'victory'), event.civId !== player, [event.civId], false, { historyOnly: true, victoryPath: path });
        break;
      }
      case 'EMBARGO_DECLARED': {
        if (event.civId !== player && event.targetCivId !== player) break;
        const actor = event.civId === player ? 'You' : nation(state, event.civId).name;
        const target = event.targetCivId === player ? 'your empire' : nation(state, event.targetCivId).name;
        report(actor + ' embargoed ' + target,
          'Trade routes are severed until turn ' + event.untilTurn + '.',
          art('icons', 'gold'), event.targetCivId === player, [event.civId, event.targetCivId], false, { historyOnly: true, victoryPath: 'economic' });
        break;
      }
      case 'BRANCH_DELAYED': {
        const actor = event.civId === player ? 'Your' : nation(state, event.civId).name + '’s';
        const host = event.targetCivId === player ? 'your capital' : nation(state, event.targetCivId).name + '’s capital';
        report(actor + ' branch opening delayed',
          'An embargo delayed the World Bank branch in ' + host + ' until turn ' + event.newTurn + '.',
          art('icons', 'gold'), event.civId === player, [event.civId, event.targetCivId], false, { historyOnly: true, victoryPath: 'economic' });
        break;
      }
      case 'BRANCH_OPENED': {
        const actor = event.civId === player ? 'You' : nation(state, event.civId).name;
        const host = event.targetCivId === player ? 'your capital' : nation(state, event.targetCivId).name + '’s capital';
        report(actor + ' opened a World Bank branch in ' + host,
          'The branch is now established.',
          art('icons', 'gold'), event.civId !== player, [event.civId, event.targetCivId], false, { historyOnly: true, victoryPath: 'economic' });
        break;
      }
      case 'BRANCH_CLOSED': {
        const actor = event.civId === player ? 'Your' : nation(state, event.civId).name + '’s';
        const host = event.targetCivId === player ? 'your capital' : nation(state, event.targetCivId).name + '’s capital';
        report(actor + ' opening branch closed in ' + host,
          event.reason === 'war' ? 'War cancelled the branch opening.' : 'The host expelled the opening branch.',
          art('icons', 'gold'), event.civId === player, [event.civId, event.targetCivId], false, { historyOnly: true, victoryPath: 'economic' });
        break;
      }
      case 'UN_VETOED': {
        const actor = event.civId === player ? 'You' : nation(state, event.civId).name;
        const target = event.targetCivId === player ? 'your' : nation(state, event.targetCivId).name + '’s';
        report(actor + ' vetoed ' + target + ' UN vote',
          'The UN Assembly vote is delayed until turn ' + event.newTurn + '.',
          art('icons', 'culture'), event.targetCivId === player, [event.civId, event.targetCivId], false, { historyOnly: true, victoryPath: 'cultural' });
        break;
      }
      case 'SPY_RESOLVED': {
        if (!event.success || !event.launchDelayed) break;
        const actor = event.civId === player ? 'Your spy' : nation(state, event.civId).name + '’s spy';
        const target = event.rivalId === player ? 'your' : nation(state, event.rivalId).name + '’s';
        report(actor + ' sabotaged ' + target + ' spaceship',
          'The flight is delayed by ' + event.launchDelayed + ' turns.',
          art('icons', 'victory'), event.rivalId === player, [event.civId, event.rivalId], false, { historyOnly: true, victoryPath: 'tech' });
        break;
      }
    }
  }
  return notices;
}
