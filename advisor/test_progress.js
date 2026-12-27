/* node advisor/test_progress.js  (after build_advisor.py) */
const fs = require('fs'), path = require('path'), assert = require('assert');
const P = require('./progress.js'), E = require('./engine.js');
const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', f + '.json'), 'utf8'));
const data = { professions: read('professions'), spells: read('spells') }, pro = P.createProgress(data);
const HEAD = '--- Forever Character Data Exporter v1.4.0, 2026-12-26 18:17, client 1.60.1 (interface 16001) ---\n\n== CHARACTER ==\n';

// ---- spells: tooltips as the game showed them to a level 22 priest with about 94 bonus healing
const priest = HEAD + `Testa - level 22 Gnome Priest (Alliance)

== LEARNED SPELLS ==
[Holy]
- Cure Disease [spell 528]
    65 Mana / 30 yd range | Instant | Removes 1 disease from the friendly target.
- Flash Heal [Rank 1, spell 2061]
    125 Mana / 40 yd range | 1.3 sec cast | Heals a friendly target for 218 to 259.
- Heal [Rank 2, spell 2055]
    205 Mana / 40 yd range | 2.6 sec cast | Heal your target for 430 to 481.
- Holy Fire [Rank 1, spell 14914]
    85 Mana / 30 yd range | 3 sec cast | Consumes the enemy in holy flames that cause 85 to 98 Holy damage.
- Lesser Heal [Rank 3, spell 2053]
    75 Mana / 40 yd range | 2.2 sec cast | Heal your target for 224 to 249.
- Renew [Rank 3, spell 6075]
    105 Mana / 40 yd range | Instant | Heals the target of 219 damage over 15 sec.
- Resurrection [Rank 2, spell 2010]
    326 Mana / 30 yd range | 8.7 sec cast | Brings a dead player back to life with 160 health and 300 mana. Cannot be cast when in combat.
[Shadow Magic]
- Devouring Plague [Rank 1, spell 2944]
    215 Mana / 30 yd range | Instant / 24 sec cooldown | Afflicts the target with a disease that causes 164 Shadow damage over 24 sec. Damage caused by the Devouring Plague heals the caster.
[Discipline]
- Contingency Plan [Rank 1, spell 1277462]
    30 yd range | Instant / 10 min cooldown | Place a Holy ward on an ally for 30 sec. The next time this ally takes damage dropping their Health below 35%, they will gain a shield absorbing 155 damage and begin healing for 219 Health over 15 sec.
- Power Word: Fortitude [Rank 2, spell 1244]
    155 Mana / 30 yd range | Instant | Power infuses the target, increasing their Stamina by 10 for 1 hrs.`;
assert.equal(E.detect(priest), 'spells');
const sp = P.parseSpells(priest), who = sp.who;
assert.deepEqual([who.name, who.level, who.cls, sp.spells.length], ['Testa', 22, 'Priest', 10]);
const heals = pro.heals(who, sp.spells), heal = (n, r) => heals.find((h) => h.n === n && h.r === r);
assert.deepEqual([...new Set(heals.map((h) => h.n))].sort(), ['Flash Heal', 'Heal', 'Lesser Heal', 'Renew']);
assert.equal(Math.round(heal('Renew', 1).heal), 139); // both read from the tooltips in game
assert.equal(Math.round(heal('Renew', 2).heal), 169);
assert.equal(heals[0].n + heals[0].r, 'Renew1');
const s22 = pro.spells(who, sp.spells);
assert(s22.now.some((s) => s.n === 'Smite') === false || s22.now.every((s) => s.level <= 22));
assert(!s22.now.some((s) => ['Starshards', 'Divine Grace', 'Touch of Weakness'].includes(s.n)), 'other races\' spells');
assert.deepEqual(s22.steps[0].level, 24);
assert(s22.steps[0].list.some((s) => s.n === 'Power Word: Shield' && s.r === 4 && s.cost === 5000));
assert(s22.trainers.length && s22.trainers.every((t) => t[1] !== 2));
assert.equal(P.healOf('70 Mana | 2 sec cast | Heals a friendly target for 89 to 103 and another 91 over 21 sec.'), 187);

// ---- rotations
const known = [...P.parseSpells(priest).spells, ...['Smite', 'Mind Blast', 'Shadow Word: Pain', 'Inner Fire', 'Power Word: Shield', 'Power Word: Fortitude'].map((n) => ({ n, id: 1, r: 2 }))];
const turn = pro.rotation(who, 'holy', known), names = (l) => l.map((s) => s.n);
assert.deepEqual(names(turn.single), ['Holy Fire', 'Smite', 'Mind Blast', 'Shadow Word: Pain', 'Shoot']);
assert(names(turn.heal).includes('Heal') && !names(turn.heal).includes('Greater Heal'));
assert(names(turn.later).includes('Prayer of Healing') && turn.train.length === 0);
// the spec is only read from spells when they tell: a priest with trainer spells alone could be any of the three
const knows = (cls, ...l) => pro.specFromSpells(cls, l.map((n) => ({ n })));
assert.equal(pro.specFromSpells('Priest', known), null);
assert.deepEqual([knows('Priest', 'Mind Flay'), knows('Priest', 'Penance', 'Holy Nova'), knows('Warrior', 'Mortal Strike'), knows('Rogue', 'Mutilate'), knows('Hunter', 'Strider Kick')], ['shadow', 'disc', 'arms', 'assa', 'sv']);
let lists = 0;
for (const [cls, specs] of Object.entries(data.spells.rotations.guides)) for (const spec of Object.keys(specs)) for (let level = 1; level <= 60; level++) {
  const char = { ...who, cls, level }, out = pro.rotation(char, spec), needs = data.spells.rotations.needs[cls];
  lists++;
  if (level >= 4) assert(out.single.length, `${cls} ${spec} has nothing at level ${level}`);
  if (level >= 40) assert(out.multi.length, `${cls} ${spec} has no list for groups at ${level}`);
  if (level >= 20 && out.heals) assert(out.heal.length, `${cls} ${spec} has no heals at ${level}`);
  for (const s of [...out.before, ...out.single, ...out.multi, ...out.heal]) assert(s.n === 'Shoot' || (needs[s.n][1] && needs[s.n][1] <= level), `${cls} ${level} ${s.n}`);
  // with every spell known, nothing is missing and replaced spells are gone
  const full = pro.rotation(char, spec, Object.entries(needs).map(([n, [id]]) => ({ n, id, r: 1 })));
  assert(!full.train.length && !full.later.length && !full.talents.length && full.single.length && full.multi.length);
  for (const k of ['before', 'single', 'multi', 'heal']) assert.equal(new Set(names(full[k])).size, full[k].length, `${cls} ${spec} repeats a spell`);
}
console.log(`ok, ${lists} rotations checked`);

// ---- recipes
const recipes = P.parseRecipes(HEAD + `Testa - level 22 Gnome Priest (Alliance)

== KNOWN RECIPES ==

Alchemy 58/75 - 3 recipes known (recorded 2026-12-26 18:20)
[Elixirs]
- Elixir of Minor Defense: Increases armor by 50 for 1 hrs.
- Minor Mana Potion: Restores 140 to 180 mana.
[Other]
- Mana Well

Tailoring 1/75 - 1 recipe known (recorded 2026-12-26 18:20)
- Bolt of Linen Cloth`);
assert.deepEqual([recipes.recipes.Alchemy.skill, recipes.recipes.Alchemy.names.length, recipes.recipes.Tailoring.max], [58, 3, 75]);
const alch = pro.profession(who, 'Alchemy', recipes.recipes.Alchemy, new Map([[2447, 20]]));
assert.deepEqual([...alch.known].sort(), ['elixir of minor defense', 'mana well', 'minor mana potion']);
assert(alch.train.ready && alch.train.n === 'Journeyman' && alch.goal === 150);

// ---- every profession, level and skill: each step can be made at that skill, and points add up
let steps = 0;
for (const [name, p] of pro.profs) for (const side of [1, 2]) for (const skill of [1, 40, 74, 120, 190, 240]) {
  const max = Math.ceil((skill + 1) / 75) * 75, char = { ...who, side, level: 60 }, out = pro.profession(char, name, { skill, max }, new Map());
  let at = skill;
  for (const s of out.steps) {
    steps++;
    assert(s.r.s <= s.from && s.r.g > s.from && s.n > 0 && s.from === at && s.to >= s.from, `${name} ${skill} ${s.r.n}`);
    assert(s.r.a || s.r.t !== undefined, 'only trainer recipes without a recipe export');
    at = s.to;
  }
  assert(out.end <= Math.max(skill, out.goal));
  for (const w of out.wanted) assert(w.src.every((x) => !x[5] || x[5] === side));
  for (const t of out.train?.at || []) assert(t[1] !== 3 - side);
  if (p.recipes.length && skill < 200 && out.end < max) console.log('  stops early:', name, skill, '->', out.end, 'of', max);
}
// materials in the bags are used first
const cloth = pro.profession(who, 'Tailoring', { skill: 1, max: 75, names: ['Bolt of Linen Cloth'] }, new Map([[2589, 60]]));
assert.equal(cloth.steps[0].tally.used.get(2589) > 0, true);
console.log(`ok, ${steps} profession steps checked`);
module.exports = { pro, P, priest, HEAD };
