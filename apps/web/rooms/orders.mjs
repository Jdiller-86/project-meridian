import { z } from 'zod';

const id = z.string().regex(/^[a-z][a-z0-9_-]{0,79}$/).refine(s =>
  !Object.hasOwn(Object.prototype,s) && s !== 'prototype');
const coord = z.object({x:z.number().int().min(0).max(35),y:z.number().int().min(0).max(35)}).strict();
const gold = z.number().int().nonnegative().max(10_000_000);
const warAim = z.discriminatedUnion('kind', [
  z.object({kind:z.literal('resource'),resource:id}).strict(),
  z.object({kind:z.literal('city'),cityId:id}).strict(),
]);
const side = z.object({gold,resources:z.array(id).max(24),charts:z.boolean().optional()}).strict();
const unit = {unitId:id}, city = {cityId:id}, civ = {civId:id}, rival = {...civ,targetCivId:id};
const production = {...city,kind:z.enum(['unit','building','wonder','project']),id};
const fields = {
  SPY_MISSION:{...civ,...city,rivalId:id,mission:z.enum(['payroll','research','sabotage'])},
  TERRAFORM_TILE:{...city,tile:coord,from:z.enum(['mountain','hills'])},
  EMBARK:{...unit,shipId:id}, DISEMBARK:{...unit,target:coord}, SEND_CARAVAN:{...city,destinationId:id},
  COMMISSION_RAILWAY:{...city,destinationId:id}, RECALL_CARAVAN:{...city,destinationId:id}, LAUNCH_SPACESHIP:civ,
  RALLY_UNITS:{unitIds:z.array(id).min(1).max(256),target:coord},
  MOVE_UNIT:{...unit,path:z.array(coord).min(1).max(1024),moveStack:z.boolean().optional(),queue:z.boolean().optional()},
  SET_AUTO_EXPLORE:{...unit,enabled:z.boolean()}, UPGRADE_UNIT:{...unit,targetTypeId:id},
  CANCEL_MOVE:unit, ATTACK_TILE:{attackerId:id,target:coord,surpriseWarOn:id.optional()}, FORM_ARMY:{tile:coord,unitTypeId:id},
  SKIP_UNIT_TURN:unit, REST_UNIT:unit, WAKE_UNIT:unit, FORTIFY_UNIT:unit, FOUND_CITY:{settlerId:id,name:z.string().trim().min(1).max(64).optional()},
  SET_PRODUCTION:production, QUEUE_PRODUCTION:production,
  EDIT_QUEUE:{...city,index:z.number().int().nonnegative(),action:z.enum(['earlier','later','remove'])},
  TOGGLE_WORK_TILE:{...city,tile:coord}, IMPROVE_TILE:{...city,tile:coord}, RUSH_BUY:city, BUY_UNIT:{...city,unitTypeId:id},
  SET_CITY_FOCUS:{...city,focus:z.enum(['food','balanced','production','trade'])},
  SELECT_TECH:{...civ,techId:id}, DEFER_GOVERNMENT:{...civ,techId:id}, ADOPT_GOVERNMENT:{...civ,governmentId:id},
  ACKNOWLEDGE_ERA:{...civ,techId:id},
  DECLARE_WAR:{...rival,aim:warAim.optional()}, OFFER_PEACE:{...rival,gold:gold.optional(),settleAim:z.literal(true).optional()}, OFFER_ALLIANCE:rival, SEND_DELEGATION:rival, DECLARE_FRIENDSHIP:rival, DENOUNCE:rival,
  CANCEL_ALLIANCE:rival, DEMAND_TRIBUTE:{...rival,gold:gold.positive()},
  PROPOSE_DIPLOMACY:{...civ,recipientCivId:id,kind:z.enum(['peace','friendship','alliance','trade','tribute']),settleAim:z.literal(true).optional(),terms:z.object({offer:side,request:side}).strict().optional()},
  RESPOND_DIPLOMACY_OFFER:{...civ,offerId:id,accept:z.boolean()},
};
const deal = z.literal('TRADE_DEAL');
export const ordersSchema = z.array(z.union([
  z.discriminatedUnion('type', Object.entries(fields).map(([type, shape]) => z.object({type:z.literal(type), ...shape}).strict())),
  z.object({type:deal, ...rival,offer:side,request:side}).strict(),
  z.object({type:deal, ...rival,resource:id,gold,buy:z.boolean()}).strict(),
])).max(256);
