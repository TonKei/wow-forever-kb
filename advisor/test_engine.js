/* node advisor/test_engine.js  (after build_advisor.py) */
const fs = require('fs'), path = require('path'), assert = require('assert');
const E = require('./engine.js');
const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', f + '.json'), 'utf8'));
const data = Object.fromEntries(['items', 'quests', 'dungeons', 'crafts', 'rules'].map((f) => [f, read(f)]));
const A = E.createAdvisor(data);
const find = (n) => { const i = data.items.find((x) => x.n === n); assert(i, 'no item ' + n); return i; };
/* An export in the exact layout of ForeverCharacterDataExporter's Gather.lua */
function sheet({ who, trees, gear, skills }) {
  const names = E.SLOTS.map((s) => s[1]);
  return ['--- Forever Character Data Exporter v1.0.0, 2026-12-26 16:00, client 1.60.1 (interface 16001) ---', '', '== CHARACTER ==', who,
    'XP: 100 / 1000 (10%)', 'Gold: 3g 20s 5c', 'Zone: Westfall - Sentinel Hill', '', '== TALENTS ==', 'Points per tree: ' + trees, '',
    '== STATS (including buffs) ==', 'Attributes: Strength 40', '', '== EQUIPPED GEAR ==',
    ...names.flatMap((n) => { const g = gear[n]; if (!g) return [`${n}: (empty)`]; const i = find(g.n || g);
      return [`${n}: ${i.n} [ilvl ${i.il}, Uncommon, item ${i.id}${g.ench ? ', enchant ' + g.ench : ''}]`, '    ' + (g.tip || 'Mail | 100 Armor')]; }),
    '', '== SKILLS ==', skills].join('\n');
}
const tank = sheet({ who: 'Test Tank - level 18 Dwarf Warrior (Alliance)', trees: 'Arms 0 / Fury 0 / Protection 9',
  gear: { 'Main hand': 'Worn Shortsword', Finger: null }, skills: 'Professions: Mining 60/75, Blacksmithing 70/150' });

// reading
assert.equal(E.detect(tank), 'character'); assert.equal(E.detect('done 6 18 783'), 'quests'); assert.equal(E.detect('hello 12'), null);
const c = E.parseCharacter(tank);
assert.deepEqual([c.name, c.level, c.race, c.cls, c.side, c.skills.Blacksmithing], ['Test Tank', 18, 3, 'Warrior', 1, 70]);
assert.equal(A.guessSpec(c), 'prot'); assert.equal(Object.keys(c.gear).length, 1);
const sky = E.parseCharacter(tank.replace('Dwarf Warrior', 'High Order Skyborne Mage'));
assert.deepEqual([sky.race, sky.cls], [95, 'Mage']);

// nothing suggested may be unusable, for every class, side, spec and a spread of levels
const cap = (cls) => ({ Warrior: 4, Paladin: 4, Hunter: 3, Shaman: 3, Rogue: 2, Druid: 2 }[cls] || 1);
let checked = 0;
for (const cls of Object.keys(E.CLASSES)) for (const spec of A.specsOf(cls)) for (const level of [12, 27, 41, 60]) for (const side of [1, 2]) {
  const char = { name: 'x', level, race: 0, cls, side, gear: {}, trees: {}, skills: {} };
  const ctx = A.context(char, { spec: spec.id }), all = A.list(ctx);
  for (const o of [...all.quests, ...all.dungeons, ...all.crafts]) for (const g of o.gains || o.drops) {
    checked++;
    assert(g.v > 0 && g.it.rl <= level + 2 && (!g.it.a || g.it.t === 4 || g.it.a <= cap(cls)), `${cls} ${level} ${g.it.n}`);
    if (spec.hand === 'shield') assert(g.it.h !== 4, 'two-hander for a tank');
  }
  for (const o of all.quests) for (const s of o.steps) assert((!s.s || s.s === side) && s.m <= level + 2, `quest ${s.n}`);
  assert(all.quests.length + all.dungeons.length > 0, `${cls} ${spec.id} ${level} has nothing`);
}

// a finished quest goes away; so does everything needed before it from the count
const ctx = A.context(c), q = A.list(ctx).quests.find((o) => o.steps.length > 1);
const after = A.context(c, { done: [q.steps[0].id] });
assert.equal(A.chain(after, q.q.id).length, q.steps.length - 1);
assert(!A.list(A.context(c, { done: [q.q.id] })).quests.some((o) => o.q.id === q.q.id));
// a two-hander must beat main hand and off hand together
const arms = A.context({ ...c, gear: {} }, { spec: 'arms' }), two = data.items.find((i) => i.h === 4 && i.t === 13 && i.rl === 15 && i.w === 9);
const alone = A.gain(arms, two).v; arms.eq.oh = { score: 5, known: true };
assert(Math.abs(alone - A.gain(arms, two).v - 5) < 1e-9);
// an item in the bags that beats the worn one is found, and a random-suffix item is read from its tooltip
const bag = E.parseInventory(`== CHARACTER ==\nTest Tank - level 18 Dwarf Warrior (Alliance)\n\n== BAGS ==\n1 of 16 slots used\n[Weapon]\n- ${find("Durgen's Crescent Axe").n} [ilvl 18, Rare, item 270256]\n    Main Hand | Axe\n- Linen Cloth x12 [Common, item 2589]`);
assert.equal(bag.items.length, 2);
assert.equal(A.context(c, { bags: bag.items }).wearNow[0].item.id, 270256);
console.log(`ok, ${checked} suggestions checked`);
module.exports = { sheet, A, E, data };
