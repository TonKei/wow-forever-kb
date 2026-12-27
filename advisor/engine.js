/* Gear advisor engine: reads the addon's exports and ranks quests, dungeons and crafts by how much
   they improve a character's gear. No page code here, so it also runs in Node (see test_engine.js). */
(function (root) {
  'use strict';
  const CLASSES = { Warrior: 1, Paladin: 2, Hunter: 3, Rogue: 4, Priest: 5, Shaman: 7, Mage: 8, Warlock: 9, Druid: 11 };
  const RACES = { Human: 1, Orc: 2, Dwarf: 3, 'Night Elf': 4, Undead: 5, Tauren: 6, Gnome: 7, Troll: 8 };
  const SLOTS = [['head', 'Head'], ['neck', 'Neck'], ['shoulder', 'Shoulder'], ['back', 'Back'], ['chest', 'Chest'],
    ['wrist', 'Wrist'], ['hands', 'Hands'], ['waist', 'Waist'], ['legs', 'Legs'], ['feet', 'Feet'], ['finger1', 'Finger 1'],
    ['finger2', 'Finger 2'], ['trinket1', 'Trinket 1'], ['trinket2', 'Trinket 2'], ['mh', 'Main hand'], ['oh', 'Off hand'],
    ['ranged', 'Ranged / relic']];
  const SLOT_NAME = Object.fromEntries(SLOTS), SLOT_KEY = Object.fromEntries(SLOTS.map(([k, n]) => [n, k]));
  const TYPE_SLOTS = { 1: ['head'], 2: ['neck'], 3: ['shoulder'], 4: ['back'], 5: ['chest'], 6: ['wrist'], 7: ['hands'],
    8: ['waist'], 9: ['legs'], 10: ['feet'], 11: ['finger1', 'finger2'], 12: ['trinket1', 'trinket2'], 14: ['ranged'] };
  const STAT_NAMES = { str: 'Strength', agi: 'Agility', sta: 'Stamina', int: 'Intellect', spi: 'Spirit', ap: 'attack power',
    rap: 'ranged attack power', sp: 'spell damage', heal: 'healing', spar: 'Arcane damage', spfi: 'Fire damage',
    spfr: 'Frost damage', spho: 'Holy damage', spna: 'Nature damage', spsh: 'Shadow damage', pen: 'spell penetration',
    hit: 'hit rating', crit: 'crit rating', haste: 'haste rating', arp: 'armor penetration', exp: 'expertise rating',
    def: 'defense rating', block: 'block rating', bv: 'block value', dodge: 'dodge rating', parry: 'parry rating',
    armor: 'armor', barmor: 'bonus armor', hp: 'health', mana: 'mana', mp5: 'mana per 5 sec', hp5: 'health per 5 sec',
    phys: 'weapon damage', fap: 'feral attack power', rar: 'Arcane resistance', rfi: 'Fire resistance',
    rfr: 'Frost resistance', rna: 'Nature resistance', rsh: 'Shadow resistance' };
  const OWNED = Symbol('owned weapons'), SET = Symbol('weapon set'); // carried along when worn gear is copied
  const LEVELING = 58; // below this the leveling weights apply

  // ---------------------------------------------------------------- reading the exports
  /* Which paste this is: 'character', 'inventory', 'spells', 'recipes', 'quests' or null */
  function detect(text) {
    if (/^== EQUIPPED GEAR ==/m.test(text)) return 'character';
    if (/^== BAGS ==/m.test(text)) return 'inventory';
    if (/^== LEARNED SPELLS ==/m.test(text)) return 'spells';
    if (/^== KNOWN RECIPES ==/m.test(text)) return 'recipes';
    if (/^\s*done(\s+\d+)*\s*$/i.test(text) || /^[\s,;]*\d+([\s,;]+\d+)+[\s,;]*$/.test(text)) return 'quests';
    return null;
  }

  function parseWho(text) {
    const m = text.match(new RegExp('^(.+?) - level (\\d+) (.*?) ?(' + Object.keys(CLASSES).join('|') + ')(?: \\((\\w+)\\))?\\s*$', 'm'));
    if (!m) return null;
    const side = m[5] === 'Horde' ? 2 : m[5] === 'Alliance' ? 1 : [2, 5, 6, 8].includes(RACES[m[3]]) ? 2 : 1;
    const race = RACES[m[3]] || (/skyborne/i.test(m[3]) ? (side === 1 ? 95 : 96) : 0);
    return { name: m[1].trim(), level: +m[2], raceName: m[3], race, cls: m[4], side };
  }

  const TOOLTIP = [[/\+(\d+) Strength/gi, 'str'], [/\+(\d+) Agility/gi, 'agi'], [/\+(\d+) Stamina/gi, 'sta'],
    [/\+(\d+) Intellect/gi, 'int'], [/\+(\d+) Spirit/gi, 'spi'], [/\+(\d+) (?:Melee )?Attack Power(?! against)/gi, 'ap'],
    [/\+(\d+) Ranged Attack Power/gi, 'rap'], [/\+(\d+) Defense/gi, 'def'], [/\+(\d+) Spell (?:Power|Damage)/gi, 'sp'],
    [/\+(\d+) (?:Spell Power|Healing)/gi, 'heal'], [/\+(\d+) Arcane Spell Damage/gi, 'spar'],
    [/\+(\d+) Fire Spell Damage/gi, 'spfi'], [/\+(\d+) Frost Spell Damage/gi, 'spfr'], [/\+(\d+) Holy Spell Damage/gi, 'spho'],
    [/\+(\d+) Nature Spell Damage/gi, 'spna'], [/\+(\d+) Shadow Spell Damage/gi, 'spsh'], [/(\d+) mana per 5/gi, 'mp5'],
    [/(?:^|\| )(\d+) Armor/gi, 'armor'], [/(\d+) Block(?: Value)?(?:$| \|)/gi, 'bv']];
  function statsFromTooltip(tip) {
    const st = {};
    for (const [re, key] of TOOLTIP) for (const m of tip.matchAll(re)) st[key] = (st[key] || 0) + +m[1];
    const dps = tip.match(/\(([\d.]+) damage per second\)/i);
    return { st, dps: dps ? +dps[1] : 0 };
  }

  function parseItemLine(line, next) {
    const m = line.match(/^(.*?)(?: x\d+)? \[([^\]]*)\]\s*$/);
    if (!m) return null;
    const id = m[2].match(/\bitem (\d+)/);
    if (!id) return null;
    const il = m[2].match(/ilvl (\d+)/);
    const count = line.match(/ x(\d+) \[[^\]]*\]\s*$/);
    return { id: +id[1], n: m[1].trim(), c: count ? +count[1] : 1, il: il ? +il[1] : 0, tip: next && /^\s{2,}\S/.test(next) ? next.trim() : '' };
  }

  function section(lines, title) {
    const at = lines.findIndex((l) => l.startsWith('== ' + title));
    if (at < 0) return [];
    const end = lines.findIndex((l, i) => i > at && /^== .* ==/.test(l));
    return lines.slice(at + 1, end < 0 ? undefined : end);
  }

  function parseCharacter(text) {
    const lines = text.replace(/\r/g, '').split('\n'), who = parseWho(text);
    if (!who) return null;
    const char = { ...who, gear: {}, trees: {}, skills: {}, caps: {} };
    const pts = text.match(/^Points per tree: (.*)$/m);
    if (pts) for (const part of pts[1].split(' / ')) { const m = part.match(/^(.*) (\d+)$/); if (m) char.trees[m[1]] = +m[2]; }
    const gear = section(lines, 'EQUIPPED GEAR');
    gear.forEach((line, i) => {
      const m = line.match(/^([A-Z][^:]*): (.*)$/);
      if (!m || !SLOT_KEY[m[1]]) return;
      const it = parseItemLine(m[2], gear[i + 1]);
      if (it) char.gear[SLOT_KEY[m[1]]] = it;
    });
    for (const line of section(lines, 'SKILLS')) for (const m of line.replace(/^[^:]*: /, '').matchAll(/([A-Z][A-Za-z' -]*?) (\d+)\/(\d+)/g)) { char.skills[m[1]] = +m[2]; char.caps[m[1]] = +m[3]; }
    return char;
  }

  function parseInventory(text) {
    const lines = text.replace(/\r/g, '').split('\n'), items = [];
    lines.forEach((line, i) => {
      if (!line.startsWith('- ')) return;
      const it = parseItemLine(line.slice(2), lines[i + 1]);
      if (it) items.push(it);
    });
    return { who: parseWho(text), items };
  }

  /* Several exports pasted at once, one after another */
  const split = (text) => text.replace(/\r/g, '').split(/^(?=--- Forever Character Data Exporter)/m).filter((t) => t.trim());

  const parseQuests = (text) => [...new Set((text.match(/\d+/g) || []).map(Number))];

  // ---------------------------------------------------------------- the advisor
  function createAdvisor(data) {
    const items = new Map(data.items.map((i) => [i.id, i])), quests = new Map(data.quests.map((q) => [q.id, q]));
    const rules = data.rules.classes, specsOf = (cls) => data.rules.weights[cls];
    const rewardOf = new Map(), dropped = new Set();
    for (const q of data.quests) for (const [id] of q.gear || []) { if (!rewardOf.has(id)) rewardOf.set(id, []); rewardOf.get(id).push(q); }
    for (const d of data.dungeons) for (const b of d.b) for (const [id] of b.loot) dropped.add(id);
    for (const [id] of data.crafts) dropped.add(id);

    function guessSpec(char) {
      const specs = specsOf(char.cls);
      let best = null, pts = 0;
      for (const s of specs) if (s.tree && (char.trees[s.tree] || 0) > pts) { best = s; pts = char.trees[s.tree]; }
      return (best || specs.find((s) => s.id === { Warrior: 'arms', Paladin: 'ret', Rogue: 'combat', Priest: 'shadow', Shaman: 'enh', Mage: 'frost', Druid: 'cat' }[char.cls]) || specs[0]).id;
    }

    function weightsFor(spec, level) {
      const w = { ...spec.w };
      if (level < LEVELING) {
        w.hit = (w.hit || 0) / 2;
        w.exp = (w.exp || 0) / 2;
        Object.assign(w, spec.lv);
      }
      return w;
    }

    /* A character with its spec, weights, worn gear and finished quests */
    function context(char, opt = {}) {
      const spec = specsOf(char.cls).find((s) => s.id === opt.spec) || specsOf(char.cls).find((s) => s.id === guessSpec(char));
      const ctx = { char, spec, level: char.level, side: char.side, cls: CLASSES[char.cls], rule: rules[char.cls],
        ahead: opt.ahead ?? 2, w: { ...weightsFor(spec, char.level), ...opt.w }, done: new Set(opt.done || []), hide: new Set(opt.hide || []),
        pvp: !!opt.pvp, solo: !!opt.solo, recipes: opt.recipes || {} };
      ctx.eq = {};
      for (const [slot] of SLOTS) if (char.gear[slot]) ctx.eq[slot] = wear(ctx, char.gear[slot], slot);
      ctx.dual = (spec.hand === 'dual' && char.level >= (ctx.cls === 4 ? 10 : 20)) || (char.gear.oh && arm(char.gear.oh, 'oh').off === 'weapon');
      // a worn quest reward that nothing else gives means its quest, and those before it, are done
      ctx.inferred = new Set();
      const mark = (id) => { if (ctx.inferred.has(id)) return; ctx.inferred.add(id); for (const p of quests.get(id)?.rq || []) mark(p); };
      for (const it of [...Object.values(char.gear), ...(opt.bags || [])]) {
        const from = dropped.has(it.id) ? [] : (rewardOf.get(it.id) || []).filter((q) => forCharacter(ctx, q));
        if (from.length === 1) mark(from[0].id);
      }
      // better items already in the bags come first: everything else is compared with them
      ctx.wearNow = [];
      const bags = (opt.bags || []).map((b) => ({ b, it: items.get(b.id) })).filter((x) => x.it && usable(ctx, x.it, ctx.level));
      pickWeapons(ctx, char.gear, bags.filter((x) => x.it.t === 13));
      const rest = bags.filter((x) => x.it.t !== 13);
      for (let n = 0; n < 20; n++) {
        let best = null;
        for (const x of rest) { const g = gain(ctx, x.it, wornStats(x.it, x.b)); if (g && (!best || g.v > best.g.v)) best = { ...x, g }; }
        if (!best) break;
        rest.splice(rest.findIndex((x) => x.b === best.b), 1);
        ctx.wearNow.push({ item: best.it, slot: best.g.slot, gain: best.g.v, old: ctx.eq[best.g.slot]?.n });
        put(ctx.eq, best.it, best.g, wornStats(best.it, best.b));
      }
      ctx.total = Math.max(1, Object.values(ctx.eq).reduce((s, e) => s + e.score, 0));
      return ctx;
    }

    const wornStats = (it, own) => (it && !it.rs) || !own.tip ? { st: it?.st || {}, dps: it?.d?.[3] || 0 } : statsFromTooltip(own.tip);

    function score(ctx, stats, slot) {
      let s = 0;
      for (const k in stats.st) s += stats.st[k] * (ctx.w[k] || 0);
      const dpsWeight = { mh: 'mh', oh: 'oh', ranged: 'rd' }[slot];
      return s + (dpsWeight ? stats.dps * (ctx.w[dpsWeight] || 0) : 0);
    }

    function wear(ctx, own, slot) {
      const it = items.get(own.id), stats = wornStats(it, own);
      return { id: own.id, n: own.n, it, two: it ? it.h === 4 : /\bTwo-Hand\b/i.test(own.tip), score: score(ctx, stats, slot), known: !!it || !!own.tip };
    }

    function put(eq, it, g, stats) {
      if (g.set) { eq[OWNED] = [...eq[OWNED], g.arm]; hold(eq, g.set); return; }
      eq[g.slot] = { id: it.id, n: it.n, it, two: false, score: g.score, known: true, stats };
    }

    // ---- weapons: always compared as a full set of both hands, out of everything the character owns
    /* An owned or offered weapon, shield or held item, and which hands it can go in */
    function arm(own, worn) {
      const it = items.get(own.id), tip = own.tip || '', stats = wornStats(it, own);
      if (it) {
        const off = it.w === 7 ? 'shield' : it.w === 5 ? 'held' : it.h === 2 || it.h === 3 ? 'weapon' : null;
        return { id: it.id, n: it.n, it, stats, worn, two: it.h === 4, main: it.h === 1 || it.h === 2, off };
      }
      const two = /\bTwo-Hand\b/i.test(tip), off = /\bShield\b/.test(tip) ? 'shield' : /Held In Off-hand/i.test(tip) ? 'held' : 'weapon';
      return { id: own.id, n: own.n, it, stats, worn, two, main: worn === 'mh' && !two, off: worn === 'oh' || /\bOne-Hand\b/i.test(tip) ? off : null };
    }
    /* Whether the spec fights with it in the off hand. Shields and held items worn anyway still count. */
    function offFits(ctx, a) {
      const hand = ctx.spec.hand;
      if (!a.off || a.off === 'weapon') return !!a.off && ctx.dual && hand !== 'shield' && hand !== 'caster';
      if (hand === 'shield') return a.off === 'shield';
      return hand === 'caster' || (hand === 'any' && a.off === 'shield') || a.worn === 'oh';
    }
    function setOf(ctx, mh, oh) {
      const m = mh ? score(ctx, mh.stats, 'mh') : 0, o = oh ? score(ctx, oh.stats, 'oh') : 0;
      return { mh, oh, m, o, v: m + o };
    }
    /* The best set from these weapons; with must, the best one that uses it. null when there is none */
    function bestSet(ctx, arms, must) {
      const hand = ctx.spec.hand, twos = hand === 'shield' ? [] : arms.filter((a) => a.two);
      let best = null;
      const offer = (mh, oh) => {
        if ((must && mh !== must && oh !== must) || (mh && mh === oh) || (mh && oh && mh.id === oh.id && mh.it?.u)) return;
        const set = setOf(ctx, mh, oh), stays = (x) => (x?.mh?.worn === 'mh') + (x?.oh?.worn === 'oh');
        if (!best || set.v > best.v + 1e-9 || (set.v > best.v - 1e-9 && stays(set) > stays(best))) best = set;
      };
      for (const a of twos) offer(a, null);
      if (hand === '2h' && twos.length) return best; // these specs are built around a two-hander
      const mains = arms.filter((a) => a.main), offs = arms.filter((a) => offFits(ctx, a));
      for (const m of [...mains, null]) for (const o of [...offs, null]) if (m || o) offer(m, o);
      return best;
    }
    /* Puts a set in both hands */
    function hold(eq, set) {
      const entry = (a, sc) => ({ id: a.id, n: a.n, it: a.it, two: a.two, score: sc, known: true, arm: a });
      delete eq.mh; delete eq.oh;
      if (set?.mh) eq.mh = entry(set.mh, set.m);
      if (set?.oh) eq.oh = entry(set.oh, set.o);
      eq[SET] = set;
    }
    function pickWeapons(ctx, gear, bags) {
      if (['mh', 'oh'].some((k) => ctx.eq[k] && !ctx.eq[k].known)) return; // a worn weapon without stats: both hands are left alone
      const worn = ['mh', 'oh'].filter((k) => gear[k]).map((k) => arm(gear[k], k)), before = bestSet(ctx, worn);
      const own = [...worn, ...bags.map((x) => arm(x.b))], set = bestSet(ctx, own);
      ctx.eq[OWNED] = own;
      const parts = [['mh', set?.mh], ['oh', set?.oh]].filter(([k, a]) => a && a.worn !== k).map(([slot, a]) => ({ item: a.it, n: a.n, slot }));
      if (parts.length) ctx.wearNow.push({ ...parts[0], also: parts[1], gain: set.v - (before?.v || 0), old: ctx.eq[parts[0].slot]?.n });
      // worn, but no use to this spec, such as a tank's two-hander
      ctx.unfit = worn.filter((a) => !bestSet(ctx, [a])).map((a) => a.n);
      hold(ctx.eq, set);
    }
    function weaponGain(ctx, it, eq) {
      if (!eq[OWNED] || (it.w === 7 || it.w === 5) && ['2h', 'dual'].includes(ctx.spec.hand)) return null;
      if (eq[OWNED].some((a) => a.id === it.id && (it.u || it.b === 1))) return null;
      const now = eq[SET], a = arm({ id: it.id }), set = bestSet(ctx, [...eq[OWNED], a], a), v = set ? set.v - (now?.v || 0) : 0;
      if (v <= 0.01) return null;
      const slot = set.mh === a ? 'mh' : 'oh', other = slot === 'mh' ? 'oh' : 'mh', dropped = [now?.mh, now?.oh].filter((x) => x && x !== set.mh && x !== set.oh);
      return { slot, v, score: slot === 'mh' ? set.m : set.o, old: dropped.map((x) => x.n).join(' and ') || null, it, arm: a, set,
        with: set[other] && set[other] !== now?.[other] ? set[other].n : null };
    }

    function usable(ctx, it, level) {
      if (it.ph || it.rl > level || (it.c && !it.c.includes(ctx.cls)) || (it.f && it.f !== ctx.side)) return false;
      if (it.t === 13) return String(it.w) in ctx.rule.weapons && (it.h !== 4 || ctx.rule.weapons[it.w]);
      if (it.t === 14) return ctx.rule.ranged.includes(it.r);
      if (it.t === 4 || !it.a) return true;
      const heaviest = ctx.rule.armor[ctx.rule.armor.length - 1];
      return ctx.rule.armor.includes(it.a) && !(it.a === heaviest && heaviest >= 3 && level < 40);
    }

    /* The slot an item improves most and by how much, or null */
    function gain(ctx, it, stats = { st: it.st || {}, dps: it.d?.[3] || 0 }, eq = ctx.eq) {
      if (it.t === 13) return weaponGain(ctx, it, eq);
      if (Object.values(eq).some((e) => e.id === it.id && (it.u || it.b === 1))) return null;
      let best = null;
      for (const slot of TYPE_SLOTS[it.t] || []) {
        if (eq[slot] && !eq[slot].known) continue;
        const s = score(ctx, stats, slot);
        const old = eq[slot]?.score || 0;
        if (s - old > 0.01 && (!best || s - old > best.v)) best = { slot, v: s - old, score: s, old: eq[slot]?.n || null, it };
      }
      return best;
    }

    // ---- quests
    const isDone = (ctx, id) => ctx.done.has(id) || ctx.inferred.has(id);
    const forCharacter = (ctx, q) => (!q.s || q.s === ctx.side) && (!q.c || !!(q.c & (1 << (ctx.cls - 1)))) &&
      (!q.r || !ctx.char.race || q.r.includes(ctx.char.race));

    /* The quests still to do for this one, in order, ending with it; null when it can't be done */
    function chain(ctx, id, seen = new Set()) {
      if (isDone(ctx, id) || seen.has(id)) return [];
      const q = quests.get(id);
      if (!q) return [];
      if (!forCharacter(ctx, q)) return null;
      seen.add(id);
      const steps = [];
      for (const p of q.rq || []) { const c = chain(ctx, p, seen); if (!c) return null; steps.push(...c); }
      if (q.ra && !q.ra.some((p) => isDone(ctx, p))) {
        const ways = q.ra.map((p) => ({ p, c: chain(ctx, p, new Set(seen)) })).filter((x) => x.c).sort((a, b) => a.c.length - b.c.length);
        if (!ways.length) return null;
        ways[0].c.forEach((s) => seen.add(s.id));
        steps.push(...ways[0].c);
      }
      return [...steps, q];
    }

    function questOption(ctx, q, eq = ctx.eq) {
      if (!q.gear || isDone(ctx, q.id) || ctx.hide.has('q' + q.id) || q.ev || !forCharacter(ctx, q)) return null;
      if ((q.k === 'pvp' && !ctx.pvp) || (q.k && ctx.solo) || (q.k === 'raid' && ctx.level < 60)) return null;
      const cap = ctx.level + ctx.ahead;
      if (q.m > cap || q.l > cap + 3) return null;
      let pick = null; const fixed = [];
      for (const [id, choice] of q.gear) {
        const it = items.get(id);
        if (ctx.hide.has('i' + id) || !usable(ctx, it, cap)) continue;
        const g = gain(ctx, it, undefined, eq);
        if (!g) continue;
        if (!choice) fixed.push(g); else if (!pick || g.v > pick.v) pick = g;
      }
      const gains = [...(pick ? [pick] : []), ...fixed];
      if (!gains.length) return null;
      const steps = chain(ctx, q.id);
      if (!steps || steps.some((s) => s.m > cap || s.l > cap + 4 || s.ev || (ctx.solo && s.k))) return null;
      const level = Math.max(...steps.map((s) => s.m), ...gains.map((g) => g.it.rl), 1);
      const v = gains.reduce((s, g) => s + g.v, 0), group = steps.some((s) => s.k === 'group'), inside = steps.some((s) => s.i || s.k === 'dungeon');
      return { kind: 'quest', id: 'q' + q.id, q, steps, gains, v, pct: v / ctx.total * 100, level, group, inside,
        rank: v / (1 + 0.4 * (steps.length - 1)) / (inside ? 2.5 : group ? 1.5 : 1) / (level > ctx.level ? 1.3 : 1) };
    }

    // ---- dungeons
    /* The chance used for ranking: few kills seen pull it toward 15%, unknown chances count little */
    function odds(boss, chance) {
      if (boss.k === 'trash') return chance ? Math.min(chance / 100, 0.05) : 0.01;
      if (!chance) return (boss.k === 'shared' ? 0.05 : 0.08) * (boss.k === 'rare' ? 0.3 : 1);
      const n = boss.seen || 5;
      return (chance / 100 * n + 0.15 * 5) / (n + 5) * (boss.k === 'rare' ? 0.3 : 1);
    }

    function dungeonOption(ctx, d, eq = ctx.eq) {
      const cap = ctx.level + ctx.ahead;
      if (ctx.solo || d.min > cap || (d.k !== 'dungeon' && ctx.level < 60) || ctx.hide.has('d' + d.n)) return null;
      const drops = [];
      for (const b of d.b) for (const [id, chance] of b.loot) {
        const it = items.get(id);
        if (ctx.hide.has('i' + id) || !usable(ctx, it, cap)) continue;
        const g = gain(ctx, it, undefined, eq);
        if (g) drops.push({ ...g, boss: b, chance, p: odds(b, chance) });
      }
      const inside = data.quests.filter((q) => q.i?.length === 1 && q.i[0] === d.map && q.k !== 'raid').map((q) => questOption(ctx, q, eq)).filter(Boolean).sort((a, b) => b.v - a.v);
      if (!drops.length && !inside.length) return null;
      // what a run is worth: per slot, the best thing you walk out with
      const perSlot = {};
      for (const x of [...drops, ...inside.flatMap((o) => o.gains.map((g) => ({ ...g, p: 1 })))]) (perSlot[x.slot] ||= []).push(x);
      let v = 0;
      for (const list of Object.values(perSlot)) { let miss = 1; for (const x of list.sort((a, b) => b.v - a.v)) { v += miss * x.p * x.v; miss *= 1 - x.p; } }
      const wings = data.dungeons.filter((x) => x.map === d.map).length > 1, enemy = !!d.side && d.side !== ctx.side;
      drops.sort((a, b) => b.v * b.p - a.v * a.p);
      return { kind: 'dungeon', id: 'd' + d.n, d, drops, quests: inside, wings, v, pct: v / ctx.total * 100, enemy, level: d.min,
        rank: v / 2.5 / (enemy ? 5 : 1) / (d.min > ctx.level ? 1.3 : 1) };
    }

    // ---- crafts
    function craftOption(ctx, [id, prof, skill, trainer, name], eq = ctx.eq) {
      const it = items.get(id), have = ctx.char.skills[prof] || 0, known = ctx.recipes[prof]?.includes(name);
      if (ctx.hide.has('i' + id) || !usable(ctx, it, ctx.level + ctx.ahead) || (it.b === 1 && !have)) return null;
      const g = gain(ctx, it, undefined, eq);
      return g && { kind: 'craft', id: 'i' + id, prof, skill, trainer: !!trainer, known: !!known, own: have >= skill && have > 0, gains: [g], v: g.v,
        pct: g.v / ctx.total * 100, level: it.rl, rank: g.v / (trainer || known ? 1 : 2) };
    }

    const byRank = (a, b) => b.rank - a.rank;
    const list = (ctx, eq) => ({ quests: data.quests.map((q) => questOption(ctx, q, eq)).filter(Boolean).sort(byRank),
      dungeons: data.dungeons.map((d) => dungeonOption(ctx, d, eq)).filter(Boolean).sort(byRank),
      crafts: data.crafts.map((c) => craftOption(ctx, c, eq)).filter(Boolean).sort(byRank) });

    /* What to do next: each step is chosen as if the quest and craft rewards before it were already worn */
    function plan(ctx, size = 8) {
      const eq = { ...ctx.eq }, picks = [], used = new Set();
      let crafts = 0;
      while (picks.length < size) {
        const all = list(ctx, eq);
        const next = [...all.quests.filter((o) => !o.inside), ...all.dungeons.filter((o) => !o.enemy), ...(crafts < 3 ? all.crafts.filter((o) => o.own && (o.trainer || o.known)) : [])]
          .filter((o) => !used.has(o.id)).sort(byRank)[0];
        if (!next || next.pct < 0.05) break;
        picks.push(next); used.add(next.id);
        if (next.kind === 'craft') crafts++;
        if (next.kind !== 'dungeon') for (const g of next.gains) put(eq, g.it, g);
      }
      return picks;
    }

    /* Per slot: the best ways to improve it */
    function bySlot(ctx, all, size = 6) {
      const out = Object.fromEntries(SLOTS.map(([k]) => [k, new Map()]));
      const add = (g, src) => { const m = out[g.slot], e = m.get(g.it.id) || { ...g, src: [] }; e.src.push(src); m.set(g.it.id, e); };
      for (const o of all.quests) for (const g of o.gains) add(g, o);
      for (const o of all.dungeons) for (const g of o.drops) add(g, { kind: 'drop', d: o.d, boss: g.boss, chance: g.chance, enemy: o.enemy });
      for (const o of all.crafts) add(o.gains[0], o);
      return Object.fromEntries(Object.entries(out).map(([k, m]) => [k, [...m.values()].sort((a, b) => b.v - a.v).slice(0, size)]));
    }

    return { items, quests, specsOf, guessSpec, context, list, plan, bySlot, chain, usable, gain, weightsFor };
  }

  const api = { SLOTS, SLOT_NAME, STAT_NAMES, CLASSES, detect, parseCharacter, parseInventory, parseQuests, parseWho, split, section, createAdvisor };
  if (typeof module !== 'undefined') module.exports = api; else root.GearAdvisor = api;
})(typeof window === 'undefined' ? globalThis : window);
