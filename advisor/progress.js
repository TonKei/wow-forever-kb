/* Next steps outside gear: professions and spells. Reads the recipe and spell exports, and works from
   data/professions.json and data/spells.json. No page code here (see test_progress.js). */
(function (root) {
  'use strict';
  const E = typeof module !== 'undefined' ? require('./engine.js') : root.GearAdvisor;
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  // ---------------------------------------------------------------- reading the exports
  /* {who, recipes: {profession: {skill, max, names}}} */
  function parseRecipes(text) {
    const out = {}; let now = null;
    for (const line of E.section(text.replace(/\r/g, '').split('\n'), 'KNOWN RECIPES')) {
      const head = line.match(/^(\S.*?)(?: (\d+)\/(\d+))? - \d+ recipes? known/);
      if (head) now = out[head[1]] = { skill: +head[2] || 0, max: +head[3] || 0, names: [] };
      else if (now && line.startsWith('- ')) now.names.push(line.slice(2).trim());
    }
    return { who: E.parseWho(text), recipes: out };
  }

  /* {who, spells: [{id, n, r, mana, cast, tip}]} */
  function parseSpells(text) {
    const lines = E.section(text.replace(/\r/g, '').split('\n'), 'LEARNED SPELLS'), spells = [];
    lines.forEach((line, i) => {
      const m = line.match(/^- (.*) \[(.*?)\]\s*$/), id = m && m[2].match(/\bspell (\d+)/);
      if (!id) return;
      const tip = /^\s{2,}\S/.test(lines[i + 1] || '') ? lines[i + 1].trim() : '';
      const rank = m[2].match(/Rank (\d+)/), mana = tip.match(/([\d,]+) Mana\b/), cast = tip.match(/([\d.]+) sec cast/);
      spells.push({ id: +id[1], n: m[1], r: rank ? +rank[1] : 0, mana: mana ? +mana[1].replace(/,/g, '') : 0, cast: cast ? +cast[1] : 0, tip });
    });
    return { who: E.parseWho(text), spells };
  }

  // ---------------------------------------------------------------- healing per mana
  /* What a healing tooltip restores in total, or 0 when the spell is no heal */
  function healOf(tip) {
    const text = tip.split(' | ').pop().replace(/(\d),(\d)/g, '$1$2');
    const m = text.match(/\bheal(?:s|ing)?\b[^.]*? (?:for|of) (\d+)(?: to (\d+))?/i);
    if (!m || /heals the caster|back to life|begin healing/i.test(text)) return 0;
    const over = text.match(/another (\d+) over/i);
    return (m[2] ? (+m[1] + +m[2]) / 2 : +m[1]) + (over ? +over[1] : 0);
  }

  function createProgress(data) {
    const profs = new Map(data.professions.professions.map((p) => [p.n, p])), items = data.professions.items;
    const maker = new Map();
    for (const p of profs.values()) for (const r of p.recipes) if (r.i) { const k = p.n + r.i; if (!maker.has(k)) maker.set(k, r); }
    const sided = (side, s) => !s || s === side;

    // ---- spells
    function spells(char, known) {
      const cls = data.spells.classes[char.cls], have = new Map();
      for (const s of known || []) have.set(s.n, Math.max(have.get(s.n) || 0, s.r));
      const missing = cls.spells.map(([id, n, r, level, cost, gated]) => ({ id, n, r, level, cost, gated }))
        .filter((s) => (have.has(s.n) ? s.r > have.get(s.n) : !s.gated));
      const now = known ? missing.filter((s) => s.level <= char.level) : [];
      const later = missing.filter((s) => s.level > char.level && (known || !s.gated)), steps = [];
      for (const s of later) { if (steps.at(-1)?.level !== s.level) { if (steps.length === 3) break; steps.push({ level: s.level, list: [] }); } steps.at(-1).list.push(s); }
      const near = cls.trainers.filter((t) => sided(char.side, t[1]) && t[2]);
      return { now, steps, cost: now.reduce((a, s) => a + s.cost, 0), trainers: [...near.filter((t) => t[1]), ...near.filter((t) => !t[1])] };
    }

    /* Every heal the character has, with its lower ranks worked out from the known one's tooltip */
    function heals(char, known) {
      const table = data.spells.heals[char.cls] || {}, out = [];
      for (const s of known || []) {
        const heal = healOf(s.tip), ranks = table[s.n];
        if (!heal || !s.mana) continue;
        out.push({ n: s.n, r: s.r, heal, mana: s.mana, per: heal / s.mana, cast: s.cast, id: s.id });
        const at = ranks?.[s.r];
        if (!at) continue;
        const base = (h) => h[1] + h[2] * Math.max(0, Math.min(char.level, h[4]) - h[3]);
        const bonus = (heal - base(at)) / at[5];
        if (bonus < 0) continue; // an old export: the numbers don't fit this level
        for (const [r, h] of Object.entries(ranks)) {
          if (+r >= s.r) continue;
          const v = base(h) + h[5] * bonus, mana = Math.round(h[6] * s.mana / at[6]);
          out.push({ n: s.n, r: +r, heal: v, mana, per: v / mana, cast: h[7], id: h[0], est: true });
        }
      }
      return out.sort((a, b) => b.per - a.per);
    }

    // ---- rotations
    /* The spec whose talent spells the character knows, or null when the spells don't tell */
    function specFromSpells(cls, known) {
      const { guides, needs } = data.spells.rotations, have = new Set((known || []).map((s) => s.n));
      const score = Object.entries(guides[cls]).filter(([id]) => id !== 'melee').map(([id, g]) => {
        const own = new Set([g.before, g.single, g.multi, g.heal].flatMap((l) => l || []).map((e) => e.s).filter((n) => !needs[cls][n][1] && have.has(n)));
        return [id, own.size];
      }).sort((a, b) => b[1] - a[1]);
      return score[0][1] > score[1][1] ? score[0][0] : null;
    }

    /* The guide's priority lists for a spec, cut down to what the character can cast.
       Without a spell export the trainer levels decide, and talents stay out. */
    function rotation(char, spec, known) {
      const guide = data.spells.rotations.guides[char.cls][spec], needs = data.spells.rotations.needs[char.cls];
      const have = new Map(); for (const s of known || []) if (!have.has(s.n) || s.r > have.get(s.n).r) have.set(s.n, s);
      const can = (n) => n === 'Shoot' || (known ? have.has(n) : needs[n][1] > 0 && needs[n][1] <= char.level);
      const later = new Map(), talents = new Map();
      const cut = (list) => (list || []).filter((e) => {
        if (e.u && can(e.u)) return false;
        if (can(e.s)) return true;
        const [id, level] = needs[e.s], s = { n: e.s, id, r: 0, level, w: e.w };
        if (!level) talents.set(e.s, talents.get(e.s) || s); else later.set(e.s, later.get(e.s) || s);
        return false;
      }).map((e) => ({ n: e.s, w: e.w, own: !!e.own, id: have.get(e.s)?.id || needs[e.s][0], r: have.get(e.s)?.r || 0 }));
      const out = { before: cut(guide.before), single: cut(guide.single), multi: cut(guide.multi), heal: cut(guide.heal) };
      const soon = [...later.values()].sort((a, b) => a.level - b.level);
      return { ...out, heals: !!guide.heal, note: guide.note || '', src: guide.src, date: guide.date,
        train: soon.filter((s) => s.level <= char.level), later: soon.filter((s) => s.level > char.level).slice(0, 4), talents: [...talents.values()] };
    }

    // ---- professions
    /* The chance of a skill point: orange always, then yellow and green. The last two are estimates. */
    const chance = (r, skill) => skill >= r.g ? 0 : skill < r.y ? 1 : skill < (r.y + r.g) / 2 ? 0.75 : 0.25;
    /* What a material is worth in copper: a vendor's price, or four times what vendors pay for it */
    function worth(id) {
      const it = items[id];
      if (!it) return 5000;
      const found = (it.v ? it.v * 4 : 5000) * (it.q >= 3 ? 10 : it.q === 2 ? 3 : 1);
      return it.b ? Math.min(it.b, found) : found;
    }
    const slow = /^Transmute|^Mooncloth$|^Salt Shaker$|Cured Rugged Hide/; // cooldowns: no way to level

    const hides = /^(Light|Medium|Heavy|Thick|Rugged) Leather$/; // pieced together from scraps: skinning gives it whole
    const matches = (names, r) => names.has(norm(r.n));
    /* An export line is "Name" or "Name: description", and a name may hold a colon itself */
    function namesOf(prof, lines) {
      const all = new Set(profs.get(prof)?.recipes.map((r) => norm(r.n))), out = new Set();
      for (const line of lines || []) {
        const parts = line.split(': ');
        for (let n = parts.length; n > 0; n--) { const name = norm(parts.slice(0, n).join(': ')); if (all.has(name)) { out.add(name); break; } }
      }
      return out;
    }

    /* Makes one of r from the stock, crafting parts where that is cheaper. Changes stock and tally. */
    function craft(prof, r, skill, stock, tally, can, depth = 0) {
      let cost = 0, points = chance(r, skill);
      for (const [id, n] of r.re) {
        const own = Math.min(stock.get(id) || 0, n); let left = n - own;
        if (own) { stock.set(id, stock.get(id) - own); tally.used.set(id, (tally.used.get(id) || 0) + own); cost += own * worth(id) * 0.1; }
        const part = maker.get(prof.n + id);
        if (left && part && part !== r && depth < 3 && !hides.test(part.n) && part.s <= skill && can(part)) {
          while (left > 0) {
            const sub = craft(prof, part, skill, stock, tally, can, depth + 1);
            cost += sub.cost; points += sub.points;
            tally.parts.set(part, (tally.parts.get(part) || 0) + 1);
            const got = part.m || 1;
            if (got > left) stock.set(id, (stock.get(id) || 0) + got - left);
            left -= got;
          }
        } else if (left) { tally.buy.set(id, (tally.buy.get(id) || 0) + left); cost += left * worth(id); }
      }
      return { cost, points };
    }
    const EFFORT = 50; // a craft that rarely gives a point costs time too
    const newTally = () => ({ used: new Map(), buy: new Map(), parts: new Map() });

    function perPoint(prof, r, skill, stock, can, fee) {
      const c = craft(prof, r, skill, new Map(stock), newTally(), can);
      return (c.cost + EFFORT + fee / Math.max(1, Math.min(10, r.g - skill))) / c.points;
    }

    /* The cheapest way from skill to goal: [{r, from, to, n, learn, tally}] */
    function route(prof, skill, goal, known, stock) {
      stock = new Map(stock);
      const learned = new Set(), steps = [], has = (r) => r.a || learned.has(r) || (known ? matches(known, r) : r.t !== undefined);
      const can = (r) => has(r) || r.t !== undefined;
      let at = skill, step = null;
      for (let n = 0; at < goal && n < 3000; n++) {
        const s = Math.floor(at + 1e-9); let best = null, stay = Infinity;
        for (const r of prof.recipes) {
          if (r.s > s || r.g <= s || !can(r) || slow.test(r.n)) continue;
          const v = perPoint(prof, r, s, stock, can, has(r) ? 0 : r.t);
          if (step && r === step.r) stay = v;
          if (!best || v < best.v) best = { r, v };
        }
        if (!best) break;
        if (!step || (stay > best.v * 1.25 && best.r !== step.r)) {
          step = { r: best.r, from: s, to: s, n: 0, learn: !has(best.r), tally: newTally() };
          steps.push(step); learned.add(best.r);
        }
        at += craft(prof, step.r, s, stock, step.tally, can).points;
        if (prof.n !== 'Enchanting' && step.r.i) stock.set(step.r.i, (stock.get(step.r.i) || 0) + (step.r.m || 1));
        step.n++; step.to = Math.min(goal, Math.floor(at + 1e-9));
      }
      return { steps, end: Math.min(goal, Math.floor(at + 1e-9)) };
    }

    /* Everything about one profession of the character. gear(item id) gives a gear gain in percent, or 0 */
    function profession(char, name, have, stock, gear = () => 0) {
      const prof = profs.get(name);
      if (!prof) return null;
      const { skill, max } = have, known = have.names ? namesOf(name, have.names) : null;
      const next = prof.ranks.find((r) => r.cap > max);
      const train = next && { ...next, ready: skill >= next.s && char.level >= next.l, at: next.at.filter((t) => sided(char.side, t[1])) };
      const goal = train && train.l <= char.level && max - skill <= 25 ? next.cap : max;
      const plan = prof.recipes.length && skill < goal ? route(prof, skill, goal, known, stock) : { steps: [], end: skill };
      const can = (r) => r.a || r.t !== undefined || (known && matches(known, r));
      // recipes from vendors, quests and drops that are worth getting
      const cheapest = Math.min(Infinity, ...prof.recipes.filter((r) => r.s <= skill && r.g > skill && can(r) && !slow.test(r.n)).map((r) => perPoint(prof, r, skill, stock, can, 0)));
      const wanted = [];
      for (const r of prof.recipes) {
        if (r.a || r.t !== undefined || !r.src || r.s > Math.max(skill + 15, 1) || (known && matches(known, r))) continue;
        const src = r.src.filter((s) => sided(char.side, s[5]) && !(s[0] === 'quest' && s[7] > char.level + 3));
        if (!src.length) continue;
        const gain = r.i ? gear(r.i) : 0, at = Math.max(skill, r.s);
        const saves = src[0][0] !== 'drop' && r.g > skill + 5 && !slow.test(r.n) && perPoint(prof, r, at, stock, can, 0) < cheapest * 0.7;
        if (gain > 0 || saves) wanted.push({ r, src, gain, saves });
      }
      const ease = (w) => ({ vendor: 1, quest: 0.8, drop: 0.2 }[w.src[0][0]]);
      wanted.sort((a, b) => b.gain * ease(b) - a.gain * ease(a) || a.r.s - b.r.s);
      const learnNow = known ? prof.recipes.filter((r) => r.t !== undefined && r.s <= skill && !matches(known, r) && r.g > skill) : [];
      const teach = prof.teach.filter((t) => sided(char.side, t[1]));
      return { name, skill, max, known, train, goal, ...plan, wanted: wanted.slice(0, 8), learnNow, teach: [...teach.filter((t) => t[1]), ...teach.filter((t) => !t[1])], gathering: !prof.recipes.length };
    }

    /* The character's professions from the recipe export and the skill list of the character export */
    function professionsOf(char, recipes) {
      const out = {};
      for (const [n, v] of Object.entries(char.skills || {})) if (profs.has(n)) out[n] = { skill: v, max: char.caps?.[n] || Math.max(75, Math.ceil(v / 75) * 75) };
      for (const [n, v] of Object.entries(recipes || {})) if (profs.has(n)) {
        const skill = Math.max(v.skill, out[n]?.skill || 0);
        out[n] = { skill, max: Math.max(v.max, out[n]?.max || 0) || 75, names: v.names };
      }
      return out;
    }

    return { spells, heals, rotation, specFromSpells, profession, professionsOf, items, profs, chance, worth };
  }

  const api = { parseRecipes, parseSpells, healOf, createProgress };
  if (typeof module !== 'undefined') module.exports = api; else root.Progress = api;
})(typeof window === 'undefined' ? globalThis : window);
