import { diplomaticMotive } from './diplomaticMotive.js';
import { aimMapButton, aimName, aimTerms, peaceReview } from './warTerms.js';
import { renderCourtRecord } from './courtRecord.js';
import type { HistoryEntry } from './eventHistory.js';
import { renderEspionage } from './espionage.js';
import { insightNote } from './insightNote.js';
import { BALANCE, CIVS_BY_ID } from '@meridian/content';
import {
  assessPeace, assessTribute, branchBlock, branchPrice, branchState, canOfferAlliance, closeBranchBlock, embargoBlock, hasWorldBank, isEmbargoed, offerBlock, peaceBlock, tributeAmount, courtActionBlock, DELEGATION_COST, isEliminated, isPlayerSeat, relation, relationshipFactors, sharesCityLocations, TRADE_DURATION, vetoUnBlock, warAimOptions,
  type Civilization, type CourtAction, type GameCommand, type GameState, type GridCoord, type SimEvent,
} from '@meridian/sim-core';
import { describeSide, renderDealTable } from './dealTable.js';
import { eras } from './codexEntries.js';
import { courtStatus } from './unitAllegiance.js';
import './diplomacy.css';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const signed = (n: number) => n > 0 ? '+' + n : String(n);
const portrait = (civ: Civilization) => '/assets/diplomacy/' + civ.templateId + '.webp';

export class DiplomacyScreen {
  private readonly dialog = byId<HTMLDialogElement>('diplomacy');
  private selected = '';
  private lastState?: GameState;
  private openedFromInbox = false;
  private locating = false;

  constructor(private readonly state: () => GameState, private readonly history: () => HistoryEntry[], private readonly dispatch: (cmd: GameCommand) => SimEvent[] | undefined,
    private readonly locate: (pos: GridCoord) => void) {
    byId('dip-close').onclick = () => this.dialog.close();
    this.dialog.onclick = e => { if (e.target === this.dialog) this.dialog.close(); };
    this.dialog.onclose = () => {
      const toggle = byId('btn-diplomacy');
      toggle.setAttribute('aria-expanded', 'false');
      const inbox = byId('btn-diplomacy-inbox');
      if (this.locating) document.querySelector<HTMLCanvasElement>('#app canvas')?.focus({preventScroll:true});
      else if (this.openedFromInbox && inbox.getClientRects().length) inbox.focus();
      else (toggle.getClientRects().length ? toggle : byId('btn-actions')).focus();
      this.locating = false;
      this.openedFromInbox = false;
    };
    byId('dip-view-record').onclick = () => {
      byId('dip-response').hidden = true;
      const record = byId('dip-ledger-title');
      record.scrollIntoView({block:'center'});
      record.focus({preventScroll:true});
    };
    byId('dip-cancel').onclick = () => {
      this.reviewWar(false);
      byId('dip-war').focus();
    };
    byId('dip-war').onclick = () => {
      this.reviewWar(true);
      byId('dip-cancel').focus();
    };
  }

  private get incomingOffers() {
    const state = this.state();
    const recipient = state.civs[state.activeCivIndex];
    if (!state.pendingOffers?.length || state.winner || !recipient?.isHuman || isEliminated(state, recipient)) return [];
    return state.pendingOffers.filter(offer =>
      offer.toCivId === recipient.id && offer.expiresTurn >= state.turn && relation(state, recipient.id, offer.fromCivId).met);
  }

  get actionableOffers() {
    const state = this.state();
    return this.incomingOffers.filter(offer => !offerBlock(state, offer));
  }

  openInbox() {
    const first = this.actionableOffers[0];
    if (!first) return;
    this.open(first.fromCivId);
    this.openedFromInbox = true;
    const heading = byId('dip-inbox-title');
    heading.scrollIntoView({block: 'center'});
    heading.focus({preventScroll: true});
  }

  open(id = this.selected) {
    this.dialog.showModal();
    byId('btn-diplomacy').setAttribute('aria-expanded', 'true');
    this.showCourt(id);
    byId('dip-close').focus({ preventScroll: true });
    this.dialog.querySelector('.dip-book')!.scrollTop = 0;
  }

  openTradeFor(partner:string, resource:string) {
    this.open(partner);
    const request = this.dialog.querySelector<HTMLInputElement>('#dip-ask [data-resource="' + resource + '"]');
    if (!request || request.disabled) return;
    request.checked = true;
    request.dispatchEvent(new Event('input',{bubbles:true}));
    request.focus();
  }

  private showCourt(id: string) {
    this.selected = id;
    this.lastState = undefined;
    byId('dip-receipt').textContent = '';
    byId('dip-response').hidden = true;
    byId<HTMLDetailsElement>('dip-earlier').open = false;
    byId('spy-report').textContent = '';
    byId<HTMLDetailsElement>('dip-espionage').open = false;
    byId<HTMLDetailsElement>('dip-relations').open = false;
    byId<HTMLDetailsElement>('dip-atlas').open = false;
    this.reviewWar(false);
    this.render();
  }

  private reviewWar(open: boolean) {
    byId('dip-war-review').hidden = !open;
    byId('dip-war').setAttribute('aria-expanded', String(open));
  }

  private issue(cmd: GameCommand, message: string, focusId: string) {
    const sender = cmd.type === 'RESPOND_DIPLOMACY_OFFER'
      ? this.incomingOffers.find(offer => offer.id === cmd.offerId)?.fromCivId : undefined;
    const events = this.dispatch(cmd);
    const rejection = events?.find(e => e.type === 'COMMAND_REJECTED');
    const completed = events?.some(e => e.type === 'DIPLOMACY_CHANGED' || e.type === 'DIPLOMACY_OFFER_RESOLVED');
    const sent = events?.some(e => e.type === 'DIPLOMACY_OFFER_RECEIVED');
    if (completed && sender && sender !== this.selected) this.showCourt(sender);
    const response = byId('dip-response');
    response.hidden = false;
    response.dataset.result = sent ? 'sent' : completed ? 'signed' : 'unissued';
    byId('dip-view-record').hidden = !completed;
    byId('dip-receipt').textContent = completed || sent ? message : rejection ? 'Order declined. ' + rejection.reason : 'Wait for your turn to issue this order.';
    const next = byId<HTMLButtonElement>(focusId);
    (next.disabled || !next.getClientRects().length ? byId('dip-close') : next).focus({ preventScroll: true });
  }

  render() {
    const state = this.state();
    if (!this.dialog.open || state === this.lastState) return;
    this.lastState = state;
    const human = state.civs.find(c => c.isHuman)!;
    const locate = (pos: GridCoord) => { this.locating = true; this.dialog.close(); this.locate(pos); };
    const met = state.civs.filter(c => c.id !== human.id && c.templateId !== 'barbarians' && !isEliminated(state, c) && relation(state, human.id, c.id).met);
    const rival = met.find(c => c.id === this.selected) ?? met[0];
    if (rival?.id !== this.selected) {
      byId('dip-response').hidden = true;
      byId<HTMLDetailsElement>('dip-earlier').open = false;
    }
    byId('dip-content').hidden = !rival;
    byId('dip-empty').hidden = !!rival;
    byId('dip-date').textContent = eras[human.era - 1] + ' · Turn ' + state.turn;
    const incoming = this.incomingOffers;
    const inbox = byId('dip-inbox'), list = byId('dip-inbox-list');
    const dispatch = rival && [...this.history()].reverse().find(entry => entry.dispatchFrom === rival.id);
    inbox.hidden = !incoming.length && !dispatch;
    byId('dip-inbox-title').textContent = dispatch ? 'Diplomatic inbox' : 'Incoming proposals';
    if (!incoming.length) list.replaceChildren();
    if (!rival) {
      this.selected = '';
      byId('dip-contacts').replaceChildren();
      byId('dip-portrait').removeAttribute('src');
      return;
    }
    this.selected = rival.id;
    if (incoming.length) {
      list.replaceChildren(
        ...incoming.map((offer) => {
          const sender = state.civs.find((c) => c.id === offer.fromCivId);
          const senderName = sender ? CIVS_BY_ID[sender.templateId]?.name ?? sender.templateId : offer.fromCivId;
          const row = document.createElement('div');
          row.className = 'dip-offer-card';
          const text = document.createElement('p');
          const summary =
            offer.kind === 'peace'
              ? sender && offer.settleAim && offer.aim
                ? senderName + ' proposes peace over ' + aimName(state,offer.aim) + '.'
                : senderName + ' proposes a Peace Treaty (10-turn truce).'
              : offer.kind === 'alliance'
                ? `${senderName} proposes a formal Alliance.`
                : offer.kind === 'friendship'
                  ? `${senderName} proposes a Declaration of Friendship.`
                  : offer.kind === 'tribute'
                    ? `${senderName} demands ${offer.terms!.request.gold} gold in tribute. Refusing costs goodwill with their court.`
                  : `${senderName} proposes a trade: they offer ${describeSide(offer.terms!.offer)} for ${describeSide(offer.terms!.request)}.`;
          text.textContent = [summary, diplomaticMotive(offer.motive), 'Respond by the end of turn ' + offer.expiresTurn + '.'].filter(Boolean).join(' ');
          const btns = document.createElement('div');
          btns.className = 'dip-buttons';
          const acceptBtn = document.createElement('button');
          acceptBtn.type = 'button';
          acceptBtn.className = 'hud-btn hud-btn-primary';
          acceptBtn.textContent = 'Accept';
          const blocked = offerBlock(state, offer) ?? (offer.kind === 'tribute' && offer.terms!.request.gold > human.gold
            ? 'You cannot pay this tribute now.' : undefined);
          if (blocked) { acceptBtn.disabled = true; acceptBtn.title = blocked; text.append(' ' + blocked); }
          acceptBtn.onclick = () =>
            this.issue(
              { type: 'RESPOND_DIPLOMACY_OFFER', civId: human.id, offerId: offer.id, accept: true },
              `Accepted ${senderName}’s ${offer.kind} proposal.`,
              'dip-receipt',
            );
          const declineBtn = document.createElement('button');
          declineBtn.type = 'button';
          declineBtn.className = 'hud-btn';
          declineBtn.textContent = 'Decline';
          declineBtn.onclick = () =>
            this.issue(
              { type: 'RESPOND_DIPLOMACY_OFFER', civId: human.id, offerId: offer.id, accept: false },
              `Declined ${senderName}’s ${offer.kind} proposal.`,
              'dip-receipt',
            );
          row.append(text);
          if (offer.settleAim && offer.aim && sender) {
            row.append(peaceReview(state,human,sender,offer.aim,'respond',blocked,locate,() => this.issue(
              {type:'RESPOND_DIPLOMACY_OFFER',civId:human.id,offerId:offer.id,accept:true},
              'Peace signed with ' + senderName + ' over ' + aimName(state,offer.aim!) + '.', 'dip-receipt')));
          } else btns.append(acceptBtn);
          btns.append(declineBtn);
          row.append(btns);
          return row;
        }),
      );
    }
    if (dispatch) {
      const row = document.createElement('div');
      row.className = 'dip-dispatch';
      const title = document.createElement('strong'), detail = document.createElement('p');
      title.textContent = 'Turn ' + dispatch.turn + ' · ' + dispatch.title;
      detail.textContent = dispatch.body;
      row.append(title, detail);
      list.append(row);
    }
    const nav = byId('dip-contacts');
    nav.replaceChildren(...met.map(c => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.court = c.id;
      btn.setAttribute('aria-pressed', String(c.id === rival.id));
      const img = document.createElement('img');
      img.src = portrait(c);
      img.alt = '';
      const name = document.createElement('strong'), status = document.createElement('small');
      name.textContent = CIVS_BY_ID[c.templateId]!.name;
      status.textContent = courtStatus(relation(state, human.id, c.id), state.turn);
      const copy = document.createElement('span');
      copy.append(name, status);
      btn.append(img, copy);
      btn.onclick = () => {
        this.showCourt(c.id);
        nav.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
      };
      return btn;
    }));
    const def = CIVS_BY_ID[rival.templateId]!;
    const pair = relation(state, human.id, rival.id);
    const deals = pair.deals.filter(d => d.expires > state.turn);
    const war = pair.status === 'war';
    const parties = { civId: human.id, targetCivId: rival.id };
    byId<HTMLImageElement>('dip-portrait').src = portrait(rival);
    byId('dip-nation').textContent = def.name;
    byId('dip-leader').textContent = def.leader;
    byId('dip-style').textContent = def.personality.style + ' · ' + eras[rival.era - 1] + ' era · ' + def.agenda.likeLabel + '; ' + def.agenda.dislikeLabel;
    byId('dip-trait').querySelector('b')!.textContent = def.alwaysOnTrait.name;
    byId('dip-trait').querySelector('span')!.textContent = def.alwaysOnTrait.description;
    const friends = (pair.friendshipUntil ?? 0) > state.turn;
    const denounced = (pair.denouncedUntil ?? 0) > state.turn;
    byId('dip-status').textContent = courtStatus(pair, state.turn);
    byId('dip-status').dataset.status = pair.status;
    const factors = relationshipFactors(state, rival.id, human.id);
    const score = Object.values(factors).reduce((sum, n) => sum + n, 0);
    const mood = score > 0 ? 'Favorable' : score < 0 ? 'Unfavorable' : 'Neutral';
    const reasons: Record<keyof typeof factors, string> = {
      'Base Personality': def.leader + (factors['Base Personality'] > 0 ? ' is inclined to cooperate.' : ' is wary of foreign powers.'),
      'Leader Agenda': factors['Leader Agenda'] > 0 ? def.agenda.likeLabel + '.' : def.agenda.dislikeLabel + '.',
      'Close Borders Tension': 'Your borders compete for ' + pair.contested + ' tiles.',
      'Active Trade': 'Your courts maintain an active supply agreement.',
      'Captured Spy': 'Their watch caught your spy. The grievance lasts until turn ' + pair.caughtSpiesUntil?.[human.id] + '.',
      'Recent Gift': 'Your gift is remembered for ' + ((pair.giftTurns?.[human.id] ?? state.turn) + TRADE_DURATION - state.turn) + ' more turns.',
      'Surprise Wars': (pair.warReactions ?? []).filter(r => r.aggressor === human.id && r.until > state.turn).map(r =>
        'Your surprise attack on ' + CIVS_BY_ID[state.civs.find(c => c.id === r.victim)!.templateId]!.name +
        (r.change > 0 ? ' pleased this court' : ' angered this court') + ' until turn ' + r.until + '.').join(' '),
      'Delegation': 'Your delegation is in residence at this court.',
      'Declared Friendship': 'Your declaration of friendship lasts until turn ' + pair.friendshipUntil + '.',
      'Denunciation': 'Public denunciation weighs on both courts until turn ' + pair.denouncedUntil + '.',
      'Military Strength': 'Your army has less than half their fighting strength.',
      'Peace Treaty / Shared War': pair.status === 'alliance' ? 'Your civilizations are allies.' : (pair.treaty || (pair.truceUntil ?? 0) > state.turn) ? 'You have signed a peace treaty.' : 'You share an enemy.',
      'Shared Threat': 'You both face a common runaway leader.',
      'Runaway Leader': 'Your rapid pace toward victory alarms this court.',
      'Victory Threat': 'Your progress toward victory worries this court. It can see your ships and wonders; it reads your treasury and milestones only through a delegation or alliance.',
      'Past War': 'Your civilizations have been at war. The grievance fades over time.',
      'Declared War on Us': 'You declared war on this court. They have not forgotten.',
      'Holds Our Cities': 'You hold cities this court founded. They want them back.',
      'Past Dealings': (pair.memories?.[rival.id] ?? []).filter(m => m.until > state.turn).map(m => ({
        refused_tribute: 'You refused their demand for tribute',
        paid_tribute: 'You paid them tribute',
        extorted: 'You extorted tribute from them',
        honored_pact: 'You honoured your defensive pact with them',
        betrayed: 'You betrayed your pact with them',
        embargoed: 'You imposed a trade embargo on them',
        vetoed_un: 'You vetoed their UN Assembly vote',
        refused_ally: 'You refused their call for allied support',
        expelled_branch: 'You expelled their opening World Bank branch',
      })[m.kind] + ' (until turn ' + m.until + ').').join(' '),
    };
    const active = (Object.keys(reasons) as (keyof typeof factors)[]).filter(key => factors[key])
      .sort((a, b) => Math.abs(factors[b]) - Math.abs(factors[a]) ||
        Number(a === 'Base Personality') - Number(b === 'Base Personality'));
    byId('dip-viewpoint').textContent = active.length ? reasons[active[0]!] : def.leader + ' has no strong feelings about your civilization yet.';
    byId('dip-score').textContent = mood + ' (' + signed(score) + ')';
    byId('dip-factors').replaceChildren(...active.flatMap(label => {
      const key = document.createElement('dt'), amount = document.createElement('dd');
      key.textContent = reasons[label];
      amount.textContent = signed(factors[label]);
      return [key, amount];
    }));
    if (!active.length) byId('dip-factors').textContent = 'No active relationship modifiers.';
    const atlas = byId<HTMLDetailsElement>('dip-atlas');
    atlas.hidden = !sharesCityLocations(pair, state.turn);
    const cities = atlas.hidden ? [] : Object.values(state.cities).filter(c => c.ownerCivId === rival.id)
      .sort((a,b) => Number(b.isCapital) - Number(a.isCapital) || a.name.localeCompare(b.name));
    atlas.querySelector('summary')!.textContent = 'Treaty map · ' + cities.length + (cities.length === 1 ? ' city' : ' cities');
    byId('dip-cities').replaceChildren(...cities.map(city => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'hud-btn';
      button.textContent = city.name + (city.isCapital ? ' · capital' : '');
      button.setAttribute('aria-label', 'Locate ' + city.name + ' on the map');
      button.onclick = () => locate(city.pos);
      return button;
    }));
    renderEspionage(state, human, rival, this.dispatch);
    const rivalIsHuman = isPlayerSeat(state, rival);
    const actions: [CourtAction,string,string,string][] = [
      ['SEND_DELEGATION','Send delegation',DELEGATION_COST + ' gold · +2 opinion until war' + insightNote(state, human, 'delegation'),def.name + ' received your delegation. ' + DELEGATION_COST + ' gold paid.'],
      ['DECLARE_FRIENDSHIP', rivalIsHuman ? 'Propose friendship' : 'Declare friendship',
        rivalIsHuman ? 'Send a bilateral friendship proposal (' + TRADE_DURATION + ' turns, shares city maps)' : '+3 opinion · Share city maps and pledge peace for ' + TRADE_DURATION + ' turns',
        rivalIsHuman ? 'Friendship proposal sent to ' + def.name + '.' : def.name + ' accepted your friendship. Ends turn ' + (state.turn + TRADE_DURATION) + '.'],
      ['DENOUNCE','Denounce','−4 opinion · Blocks new pacts for ' + TRADE_DURATION + ' turns','Denunciation of ' + def.name + ' issued.'],
    ];
    byId('dip-envoys').replaceChildren(...(war ? [] : actions.map(([type,label,effect,receipt]) => {
      const row = document.createElement('div'), button = document.createElement('button'), note = document.createElement('small');
      const blocked =
        rivalIsHuman && type === 'DECLARE_FRIENDSHIP'
          ? pair.status === 'alliance'
            ? 'You are already allies.'
            : friends
              ? 'Friendship ends on turn ' + pair.friendshipUntil + '.'
              : denounced
                ? 'Denunciation ends on turn ' + pair.denouncedUntil + '.'
                : undefined
          : courtActionBlock(state, human.id, rival.id, type);
      button.id = 'dip-' + type.toLowerCase(); button.className = 'hud-btn'; button.type = 'button';
      button.disabled = !!blocked;
      const icon = document.createElement('img');
      icon.alt = ''; icon.src = '/assets/diplomacy/' + type.toLowerCase() + '.webp';
      const caption = document.createElement('span');
      caption.textContent = type === 'SEND_DELEGATION' && pair.delegations?.includes(human.id) ? 'Delegation in residence' :
        type === 'DECLARE_FRIENDSHIP' && friends ? 'Declared friends' :
        type === 'DENOUNCE' && denounced ? 'Denunciation active' : label;
      button.append(icon, caption);
      note.id = button.id + '-note'; note.textContent = blocked ?? effect;
      button.setAttribute('aria-describedby', note.id);
      const begin = () => {
        if (type === 'DENOUNCE') {
          caption.textContent = 'Confirm denunciation';
          const cancel = document.createElement('button');
          cancel.type = 'button'; cancel.className = 'hud-btn'; cancel.textContent = 'Cancel';
          cancel.onclick = () => { cancel.remove(); caption.textContent = label; button.onclick = begin; button.focus(); };
          row.append(cancel);
          button.onclick = () => this.issue({ ...parties, type }, receipt, 'dip-receipt');
          cancel.focus();
        } else if (rivalIsHuman && type === 'DECLARE_FRIENDSHIP') {
          this.issue({ type: 'PROPOSE_DIPLOMACY', civId: human.id, recipientCivId: rival.id, kind: 'friendship' }, receipt, 'dip-receipt');
        } else this.issue({ ...parties, type }, receipt, 'dip-receipt');
      };
      button.onclick = begin;
      row.append(button,note); return row;
    })));
    if (!war && !rivalIsHuman) {
      const gold = tributeAmount(state, rival);
      const verdictT = assessTribute(state, human.id, rival.id, gold);
      const row = document.createElement('div'), button = document.createElement('button'), note = document.createElement('small');
      button.id = 'dip-demand_tribute'; button.className = 'hud-btn'; button.type = 'button';
      button.textContent = 'Demand ' + gold + ' gold tribute';
      const cooling = (human.lastTributeDemand ?? -Infinity) + BALANCE.tribute.cooldownTurns > state.turn;
      button.disabled = gold < 1 || cooling || pair.status !== 'peace' || friends || (pair.truceUntil ?? 0) > state.turn;
      note.id = button.id + '-note';
      note.textContent = button.disabled ? (cooling ? 'You demanded tribute too recently.' : 'Not possible under your current relations.')
        : (verdictT.accept ? 'They fear your army and would likely pay. ' : verdictT.reason + ' ') + 'A refusal angers your own court; payment angers theirs.';
      button.setAttribute('aria-describedby', note.id);
      button.onclick = () => this.issue({ ...parties, type: 'DEMAND_TRIBUTE', gold }, 'Tribute demand sent to ' + def.name + '.', 'dip-receipt');
      row.append(button, note);
      byId('dip-envoys').append(row);
    }
    if (!war) {
      const embBlocked = embargoBlock(state, human.id, rival.id);
      const row = document.createElement('div'), button = document.createElement('button'), note = document.createElement('small');
      button.id = 'dip-embargo'; button.className = 'hud-btn'; button.type = 'button';
      button.textContent = (pair.embargoes?.[human.id] ?? 0) > state.turn ? 'Embargo active' : 'Impose embargo';
      button.disabled = !!embBlocked;
      note.id = button.id + '-note';
      note.textContent = embBlocked ?? ('Sever trade routes for ' + BALANCE.embargo.durationTurns + ' turns, cut their trade income, raise their branch price, and delay an opening World Bank branch.');
      button.setAttribute('aria-describedby', note.id);
      button.onclick = () => this.issue({ ...parties, type: 'EMBARGO' }, 'Trade embargo imposed on ' + def.name + '.', 'dip-receipt');
      row.append(button, note);
      byId('dip-envoys').append(row);
    }
    if (hasWorldBank(state, human.id)) {
      const existing = branchState(state, human.id, rival.id);
      const blocked = branchBlock(state, human.id, rival.id);
      const price = branchPrice(state, human.id, rival.id);
      const row = document.createElement('div');
      row.className = 'dip-envoy-row';
      const button = document.createElement('button');
      const note = document.createElement('p');
      button.id = 'dip-open-branch';
      button.type = 'button';
      button.textContent = existing?.status === 'open'
        ? 'World Bank branch open'
        : existing?.status === 'opening'
          ? 'Branch opening (turn ' + existing.readyTurn + ')'
          : 'Open World Bank branch · ' + price.toLocaleString('en-US') + 'g';
      button.disabled = !!blocked;
      note.id = button.id + '-note';
      const surcharge = isEmbargoed(state, human.id, rival.id) ? ' Includes embargo surcharge.' : '';
      note.textContent = blocked ?? ('Open a permanent World Bank branch in ' + def.name + '’s capital over ' + BALANCE.branch.openTurns + ' turns.' + surcharge);
      button.setAttribute('aria-describedby', note.id);
      button.onclick = () => this.issue({ ...parties, type: 'OPEN_BRANCH' }, 'Opening a World Bank branch in ' + def.name + '’s capital.', 'dip-receipt');
      row.append(button, note);
      byId('dip-envoys').append(row);
    }
    const rivalBranch = branchState(state, rival.id, human.id);
    if (rivalBranch) {
      const expelBlocked = closeBranchBlock(state, human.id, rival.id);
      const row = document.createElement('div');
      row.className = 'dip-envoy-row';
      const button = document.createElement('button');
      const note = document.createElement('p');
      button.id = 'dip-close-branch';
      button.type = 'button';
      button.textContent = rivalBranch.status === 'open' ? 'Rival World Bank branch open' : 'Expel opening branch';
      button.disabled = !!expelBlocked;
      note.id = button.id + '-note';
      note.textContent = expelBlocked ?? ('Cancel ' + def.name + '’s opening World Bank branch and block reopening for ' + BALANCE.branch.expelCooldownTurns + ' turns (costs opinion).');
      button.setAttribute('aria-describedby', note.id);
      button.onclick = () => this.issue({ ...parties, type: 'CLOSE_BRANCH' }, 'Expelled ' + def.name + '’s opening World Bank branch.', 'dip-receipt');
      row.append(button, note);
      byId('dip-envoys').append(row);
    }
    if (rival.unAssemblyTurn !== undefined) {
      const vetoBlocked = vetoUnBlock(state, human.id, rival.id);
      const row = document.createElement('div'), button = document.createElement('button'), note = document.createElement('small');
      button.id = 'dip-veto_un'; button.className = 'hud-btn'; button.type = 'button';
      button.textContent = 'Veto UN Assembly';
      button.disabled = !!vetoBlocked;
      note.id = button.id + '-note';
      note.textContent = vetoBlocked ?? ('Delay ' + def.name + '’s UN vote by ' + BALANCE.culture.vetoDelayTurns + ' turns (requires an allied court).');
      button.setAttribute('aria-describedby', note.id);
      button.onclick = () => this.issue({ ...parties, type: 'VETO_UN' }, 'Vetoed ' + def.name + '’s UN Assembly vote.', 'dip-receipt');
      row.append(button, note);
      byId('dip-envoys').append(row);
    }
    const treaty = byId<HTMLButtonElement>('dip-treaty-action');
    const allied = pair.status === 'alliance';
    // A computer court weighs the war before it signs; show its terms up front.
    const verdict = war && !rivalIsHuman ? assessPeace(state, rival.id, human.id) : undefined;
    const price = verdict && !verdict.accept && verdict.price > 0 ? verdict.price : 0;
    const peaceRefusal = war && !rivalIsHuman ? peaceBlock(state, human.id, rival.id, price) : undefined;
    treaty.hidden = false;
    treaty.disabled = war ? !!peaceRefusal : !allied && !canOfferAlliance(pair, state.turn);
    treaty.textContent = war ? (price ? 'Offer ' + price + ' gold for peace' : 'Propose peace') : allied ? 'Dissolve alliance' : 'Offer alliance';
    treaty.onclick = () => allied
      ? this.issue({ ...parties, type: 'CANCEL_ALLIANCE' }, 'Alliance with ' + def.name + ' dissolved.', 'dip-war')
      : rivalIsHuman
      ? this.issue(
          { type: 'PROPOSE_DIPLOMACY', civId: human.id, recipientCivId: rival.id, kind: war ? 'peace' : 'alliance' },
          (war ? 'Peace' : 'Alliance') + ' proposal sent to ' + def.name + '.',
          'dip-war',
        )
      : this.issue(war ? { ...parties, type: 'OFFER_PEACE', ...(price && { gold: price }) } : { ...parties, type: 'OFFER_ALLIANCE' },
          war ? 'Peace agreed with ' + def.name + (price ? ' for ' + price + ' gold.' : '.') : 'Alliance formed with ' + def.name + '.', 'dip-war');
    byId('dip-treaty-note').textContent = war ? (peaceRefusal ?? (price ? verdict!.reason + ' Paying ends hostilities.' :
      'Peace ends hostilities, reopens trade and reveals both sides’ cities.')) :
      allied ? 'Allied courts share every city location and defend each other: if either is attacked, the other joins the war.' :
      denounced ? 'An alliance must wait until turn ' + pair.denouncedUntil + '.' :
      friends || deals.length ? 'Your courts can now sign an alliance and keep sharing city maps.' : 'Declare friendship or sign a supply agreement to unlock an alliance.';
    const settlement = byId('dip-settlement');
    const statedAim = pair.warAim;
    settlement.replaceChildren();
    if (war && statedAim && pair.aggressor) {
      settlement.append(peaceReview(state,human,rival,statedAim,rivalIsHuman ? 'propose' : 'sign',undefined,locate,() => {
        const subject = aimName(state,statedAim);
        if (rivalIsHuman) this.issue(
          {type:'PROPOSE_DIPLOMACY',civId:human.id,recipientCivId:rival.id,kind:'peace',settleAim:true},
          'Peace proposal over ' + subject + ' sent to ' + def.name + '. Awaiting their response.', 'dip-receipt');
        else this.issue({...parties,type:'OFFER_PEACE',settleAim:true},
          'Peace signed with ' + def.name + ' over ' + subject + '.', 'dip-receipt');
      }));
    }
    byId('dip-war').hidden = war;
    byId<HTMLButtonElement>('dip-war').disabled = friends;
    if (war || friends) this.reviewWar(false);
    const defenders = state.civs.filter(c => c.id !== rival.id && c.id !== human.id && c.templateId !== 'barbarians' &&
      !isEliminated(state, c) && relation(state, c.id, rival.id).status === 'alliance' &&
      relation(state, c.id, human.id).status !== 'alliance' && relation(state, c.id, human.id).status !== 'war');
    byId('dip-war-terms').textContent = 'Declare war on ' + def.name + '? ' +
      (pair.status === 'alliance' ? 'This betrays your alliance, and every court will remember it. ' : '') +
      (defenders.length ? 'Their allies ' + defenders.map(c => CIVS_BY_ID[c.templateId]!.name).join(' and ') + ' will join the war against you. ' : '') +
      (deals.length ? 'All ' + (deals.length === 1 ? 'trade with this court ends' : deals.length + ' trade agreements end') + ' immediately.' : 'Your units may attack each other immediately.');
    byId('dip-confirm').onclick = () => {
      this.reviewWar(false);
      this.issue({ ...parties, type: 'DECLARE_WAR' }, 'War declared on ' + def.name + '.', 'dip-treaty-action');
    };
    const aim = !war && !friends ? warAimOptions(state,human.id,rival.id)[0] : undefined;
    const aimText = byId('dip-aim-terms'), aimButton = byId<HTMLButtonElement>('dip-confirm-aim');
    aimText.hidden = aimButton.hidden = !aim;
    aimText.replaceChildren();
    if (aim) {
      aimText.textContent = 'Recommended war aim: ' + aimTerms(state,aim,CIVS_BY_ID[human.templateId]!.name,true);
      const map = aimMapButton(state,human,rival.id,aim,locate);
      if (map) aimText.append(' ',map);
      aimButton.textContent = 'Declare war for ' + aimName(state,aim);
      aimButton.onclick = () => {
        this.reviewWar(false);
        this.issue({...parties,type:'DECLARE_WAR',aim},'War declared on ' + def.name + ' for ' + aimName(state,aim) + '.', 'dip-treaty-action');
      };
    }
    renderCourtRecord(pair,state,human,rival,this.history());
    renderDealTable(state, human, rival, war, terms => {
      if (rivalIsHuman) {
        this.issue(
          { type: 'PROPOSE_DIPLOMACY', civId: human.id, recipientCivId: rival.id, kind: 'trade', terms },
          'Trade proposal sent to ' + def.name + '.',
          'dip-receipt',
        );
        return;
      }
      const offered = describeSide(terms.offer), requested = describeSide(terms.request);
      const message = requested ? def.name + ' accepted the deal. ' +
        [offered && 'You gave ' + offered + '.', 'You received ' + requested + '.'].filter(Boolean).join(' ') :
        def.name + ' received your gift of ' + offered + '.';
      this.issue({ ...parties, type: 'TRADE_DEAL', ...terms }, message, 'dip-receipt');
    });
  }
}
