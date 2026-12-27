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
// ---- weapons are compared as full sets, for the spec, out of worn gear and bags together
const own = (i) => ({ id: i.id, n: i.n, il: i.il, tip: '' });
const arms = (cls, level, worn, bags, spec) => A.context({ name: 'x', level, race: 0, cls, side: 1, trees: {}, skills: {},
  gear: Object.fromEntries(Object.entries(worn).map(([k, i]) => [k, own(i)])) }, { spec, bags: bags.map(own) });
const hands = (x) => [x.eq.mh?.id, x.eq.oh?.id], power = (x) => (x.eq.mh?.score || 0) + (x.eq.oh?.score || 0);
const weapon = (level, test) => data.items.filter((i) => i.t === 13 && !i.rs && !i.ph && !i.f && !i.c && i.rl <= level && i.rl > level - 8 && test(i)).sort((a, b) => b.il - a.il)[0];
const big = weapon(24, (i) => i.h === 4 && i.w === 9), sword = weapon(24, (i) => i.h === 2 && i.w === 9), shield = weapon(24, (i) => i.w === 7);
// one warrior, both sets owned: each spec finds its own, whichever is worn
for (const [worn, bags] of [[{ mh: big }, [sword, shield]], [{ mh: sword, oh: shield }, [big]]]) {
  assert.deepEqual(hands(arms('Warrior', 24, worn, bags, 'prot')), [sword.id, shield.id]);
  assert.deepEqual(hands(arms('Warrior', 24, worn, bags, 'arms')), [big.id, undefined]);
}
const swap = arms('Warrior', 24, { mh: big }, [sword, shield], 'prot');
assert.deepEqual([swap.wearNow.length, swap.wearNow[0].also.slot, swap.unfit], [1, 'oh', [big.n]]);
// a tank with only a two-hander has nothing in hand yet, so any one-hander helps
const bare = arms('Warrior', 24, { mh: big }, [], 'prot');
assert.deepEqual(hands(bare), [undefined, undefined]); assert(A.gain(bare, sword).v > 0); assert.equal(A.gain(bare, big), null);
// two pieces that only beat a staff together, and a drop that needs the partner in the bags
const orb = weapon(60, (i) => i.w === 5 && i.st?.int > 5), staff = data.items.filter((i) => i.w === 8 && i.t === 13 && !i.rs && i.st?.int && i.rl <= 60);
const mainInt = data.items.filter((i) => i.w === 2 && i.h === 1 && !i.rs && !i.ph && i.st?.int && i.rl <= 60);
let pairs = 0;
for (const st of staff) for (const m of mainInt) {
  const v = (list, worn = {}) => power(arms('Mage', 60, worn, list, 'frost')), s = v([st]), a = v([m]), o = v([orb]);
  if (!(a < s && o < s && a + o > s) || pairs > 20) continue;
  pairs++;
  const both = arms('Mage', 60, { mh: st }, [m, orb], 'frost'), drop = A.gain(arms('Mage', 60, { mh: st }, [orb], 'frost'), m);
  assert.deepEqual(hands(both), [m.id, orb.id]);
  assert(Math.abs(drop.v - (a + o - s)) < 1e-6 && drop.with === orb.n && drop.old === st.n);
}
assert(pairs > 0, 'no pair to test');
// for every spec: the same weapons give the same best set whether worn or carried, and more weapons never make it worse
let seed = 7; const pick = (l) => l[(seed = (seed * 48271) % 2147483647) % l.length];
for (const cls of Object.keys(E.CLASSES)) for (const spec of A.specsOf(cls)) for (const level of [22, 60]) {
  const probe = arms(cls, level, {}, [], spec.id), pool = data.items.filter((i) => i.t === 13 && !i.rs && i.h && A.usable(probe, i, level));
  for (let n = 0; n < 12; n++) {
    const kit = [pick(pool), pick(pool), pick(pool), pick(pool)], all = arms(cls, level, {}, kit, spec.id), less = arms(cls, level, {}, kit.slice(1), spec.id);
    if (all.eq.mh && spec.hand !== '2h') {
      const worn = arms(cls, level, Object.fromEntries([['mh', all.eq.mh], ['oh', all.eq.oh]].filter((x) => x[1]).map(([k, e]) => [k, e.it])), kit.filter((i) => ![all.eq.mh.id, all.eq.oh?.id].includes(i.id)), spec.id);
      assert(Math.abs(power(worn) - power(all)) < 1e-6 && !worn.wearNow.some((w) => w.item.t === 13), `${cls} ${spec.id}`);
    }
    if (spec.hand !== '2h') assert(power(all) >= power(less) - 1e-6);
    const g = A.gain(less, kit[0]), got = Math.max(0, power(all) - power(less)); // an offered weapon counts the same as an owned one
    if (g && spec.hand !== '2h') assert(Math.abs(g.v - got) < 1e-6, `${cls} ${spec.id} ${kit[0].n}`);
    if (spec.hand === 'shield') assert(!all.eq.mh?.two);
    if (all.eq.mh?.two) assert(!all.eq.oh);
  }
}
// an item in the bags that beats the worn one is found, and a random-suffix item is read from its tooltip
const bag = E.parseInventory(`== CHARACTER ==\nTest Tank - level 18 Dwarf Warrior (Alliance)\n\n== BAGS ==\n1 of 16 slots used\n[Weapon]\n- ${find("Durgen's Crescent Axe").n} [ilvl 18, Rare, item 270256]\n    Main Hand | Axe\n- Linen Cloth x12 [Common, item 2589]`);
assert.equal(bag.items.length, 2);
assert.equal(A.context(c, { bags: bag.items }).wearNow[0].item.id, 270256);
console.log(`ok, ${checked} suggestions checked`);
module.exports = { sheet, A, E, data };
