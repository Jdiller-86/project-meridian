import { CIVS_BY_ID, RESOURCES_BY_ID, UNITS_BY_ID } from '@meridian/content';
import {
  aimPeaceBlock, availableResource, getTileVisibility, knowsCity, previewAimPeace, productionBlock, relation, PEACE_TRUCE_TURNS,
  type Civilization, type GameState, type GridCoord, type WarAim,
} from '@meridian/sim-core';
import { orderName } from './cityPlanning.js';
import { missingSupply } from './productionSupply.js';

export function aimName(state: GameState, aim: WarAim) {
  return aim.kind === 'resource' ? RESOURCES_BY_ID[aim.resource]!.name : state.cities[aim.cityId]?.name ?? 'the named city';
}

export function aimTerms(state: GameState, aim: WarAim, beneficiary: string, goal = false) {
  const name = aimName(state, aim);
  const terms = aim.kind === 'city' ? 'permanent control of ' + name : 'one copy of ' + name + ' for ' + PEACE_TRUCE_TURNS + ' turns';
  const verb = goal ? ' seeks ' : aim.kind === 'city' ? ' gains ' : ' receives ';
  return beneficiary + verb + terms + '.';
}

export function aimMapButton(state: GameState, viewer: Civilization, supplier: string, aim: WarAim, locate: (pos: GridCoord) => void) {
  let pos: GridCoord | undefined;
  if (aim.kind === 'city') {
    const city = state.cities[aim.cityId];
    if (city && knowsCity(viewer, city, state.map.width)) pos = city.pos;
  } else {
    const tech = RESOURCES_BY_ID[aim.resource]!.revealTech;
    if (!tech || viewer.unlockedTechs.includes(tech)) {
      pos = state.map.tiles.find(t => {
        if (t.resource !== aim.resource || t.ownerCivId !== supplier) return false;
        const visibility = getTileVisibility(viewer,t.x,t.y,state.map.width);
        return visibility === 'VISIBLE' || (supplier === viewer.id && visibility === 'EXPLORED');
      });
    }
  }
  if (!pos) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'hud-btn dip-aim-map';
  button.textContent = 'Locate ' + aimName(state, aim) + ' on map';
  const location = pos;
  button.onclick = () => locate(location);
  return button;
}

// Both courts read the same transfer terms. Workshop and holdings forecasts belong to the viewing seat.
export function peaceReview(state: GameState, viewer: Civilization, rival: Civilization, aim: WarAim, mode: 'sign' | 'propose' | 'respond',
  blocked: string | undefined, locate: (pos: GridCoord) => void, sign: () => void) {
  const propose = mode === 'propose';
  const proposer = mode === 'respond' ? rival : viewer, recipient = mode === 'respond' ? viewer : rival;
  const pair = relation(state, viewer.id, rival.id);
  const receiving = pair.aggressor === viewer.id;
  const beneficiary = receiving ? viewer : rival;
  const name = aimName(state, aim), nation = CIVS_BY_ID[beneficiary.templateId]!.name;
  const details = document.createElement('details');
  details.className = 'dip-peace-review';
  const heading = document.createElement('summary');
  heading.textContent = 'Review peace terms · ' + name;
  details.append(heading);
  details.ontoggle = () => {
    if (!details.open || details.childElementCount > 1) return;
    const reason = blocked ?? aimPeaceBlock(state,proposer.id,recipient.id);
    const content = document.createElement('div');
    content.className = 'dip-peace-terms';
    const line = (copy:string) => {
      const p = document.createElement('p');
      p.textContent = copy;
      content.append(p);
    };
    if (!blocked) line(aimTerms(state,aim,nation));
    const projected = !reason && previewAimPeace(state,proposer.id,recipient.id);
    if (projected) {
      if (aim.kind === 'city') {
        const city = state.cities[aim.cityId]!;
        if (city.ownerCivId === beneficiary.id) {
          line('The treaty recognizes the occupation. The city and its garrison stay in place.');
        } else {
          const queue = city.ownerCivId === viewer.id && city.productionQueue[0];
          line('The city keeps its population and buildings. Its workshop clears' +
            (queue ? ', canceling ' + orderName(queue) : '') + '. Its former garrison returns to friendly territory.');
          if (city.ownerCivId === viewer.id) {
            const displaced = Object.values(state.units).filter(u => u.ownerCivId === viewer.id && !u.transportId &&
              u.pos.x === city.pos.x && u.pos.y === city.pos.y);
            for (const unit of displaced) {
              const pos = projected.units[unit.id]!.pos;
              const home = Object.values(projected.cities).find(c => c.ownerCivId === viewer.id && c.pos.x === pos.x && c.pos.y === pos.y);
              line(UNITS_BY_ID[unit.typeId]!.name + ' moves to ' + (home?.name ?? '(' + pos.x + ', ' + pos.y + ')') + '.');
            }
          }
          const before = state.map.tiles.filter(t=>t.ownerCivId === viewer.id).length;
          const after = projected.map.tiles.filter(t=>t.ownerCivId === viewer.id).length;
          line('Your territory: ' + before + ' → ' + after + ' plots.');
        }
      }
      const stocks = Object.values(RESOURCES_BY_ID).flatMap(resource => {
        if (!resource || resource.category === 'bonus') return [];
        const before = availableResource(state,viewer.id,resource.id), after = availableResource(projected,viewer.id,resource.id);
        if (before === after && (aim.kind !== 'resource' || aim.resource !== resource.id)) return [];
        return [resource.name + ' ' + before + ' → ' + after];
      });
      if (stocks.length) line('Your available supply: ' + stocks.join(' · ') + '.');
      for (const city of Object.values(state.cities)) {
        const next = projected.cities[city.id], order = city.productionQueue[0];
        if (city.ownerCivId !== viewer.id || next?.ownerCivId !== viewer.id || order?.kind !== 'unit') continue;
        const prior = productionBlock(state,city,order), after = productionBlock(projected,next,order);
        const item = orderName(order) + ' in ' + city.name;
        if (prior === 'waiting' && !after) line(item + ' will resume.');
        else if (!prior && after === 'waiting') line(item + ' will pause.');
        else if (after === 'waiting' && aim.kind === 'resource' && missingSupply(projected,viewer.id,order).includes(aim.resource)) {
          line(item + ' will stay paused for lack of ' + name + '.');
        }
      }
    }
    if (reason) line(reason + ' You can still review ordinary peace terms.');
    const controls = document.createElement('div');
    controls.className = 'dip-buttons';
    const map = aimMapButton(state,viewer,receiving ? rival.id : viewer.id,aim,locate);
    if (map) controls.append(map);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = aim.kind === 'city' && !receiving ? 'dip-danger' : 'hud-btn hud-btn-primary';
    if (reason) button.textContent = 'Terms unavailable';
    else if (aim.kind === 'city' && state.cities[aim.cityId]?.ownerCivId === beneficiary.id) {
      button.textContent = (propose ? 'Propose recognizing ' : 'Recognize ') + nation + '’s control of ' + name + (propose ? ' for peace' : ' and make peace');
    } else if (aim.kind === 'city') {
      button.textContent = propose ? (receiving ? 'Request ' + name + ' for peace' : 'Offer ' + name + ' to ' + nation + ' for peace') :
        receiving ? 'Accept ' + name + ' and make peace' : 'Give ' + name + ' to ' + nation + ' and make peace';
    } else {
      const verb = receiving ? 'Import ' : 'Export ';
      button.textContent = propose ? 'Propose an ' + verb.toLowerCase().trim() + ' of ' + name + ' for peace' : verb + name + ' for peace';
    }
    button.disabled = !projected;
    button.onclick = sign;
    controls.append(button);
    content.append(controls);
    details.append(content);
  };
  return details;
}
