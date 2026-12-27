"""Build the data files for the gear advisor page (advisor/index.html) into advisor/data/.

    python advisor/build_advisor.py              # download the sources and build
    python advisor/build_advisor.py --src DIR    # use files already in DIR

Sources, all built from the live WoW Forever game, not Classic:
  * github.com/wowsims/forever (MIT): item stats, including items hidden in the client tables,
    and which weapons and armor each class can use
  * github.com/Danpiel/foreverdata (MIT, partly EG Link data by Efficient Games, CC BY 4.0):
    dungeon loot with the drop chances players saw, quests with their chains, recipes
  * github.com/JIVESCORP/eg-link-output-wowf (EG Link data by Efficient Games, CC BY 4.0): what trainers
    teach, at what level and price, and where players gathered materials
  * this repo's own published api/items.json: vendor sell prices, used as a rough measure of a material's worth
"""
import argparse
import json
import os
import re
import urllib.request
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "data")
WS = "https://raw.githubusercontent.com/wowsims/forever/master/"
FD = "https://raw.githubusercontent.com/Danpiel/foreverdata/main/"
EG = "https://raw.githubusercontent.com/JIVESCORP/eg-link-output-wowf/main/data/"
FILES = {
    "db.json": WS + "assets/database/db.json",
    "leftover_db.json": WS + "assets/database/leftover_db.json",
    "capabilities.ts": WS + "ui/sim/player/classes/capabilities_auto_gen.ts",
    "loot.json": FD + "loot.json",
    "quests.json": FD + "quests.json",
    "professions.json": FD + "professions.json",
    "spells.go": WS + "sim/core/spelldata/spells_auto_gen.go",
    "kb_items.json": "https://gblaku.github.io/wow-forever-kb/api/items.json",
}
# Stat numbers of wowsims' proto/common.proto (enum Stat)
STATS = {0: "str", 1: "agi", 2: "sta", 3: "int", 4: "heal", 5: "sp", 6: "spar", 7: "spfi", 8: "spfr", 9: "spho",
         10: "spna", 11: "spsh", 12: "pen", 13: "spi", 14: "ap", 15: "rap", 16: "fap", 17: "hit", 18: "crit",
         19: "haste", 20: "arp", 21: "exp", 22: "def", 23: "block", 24: "bv", 25: "dodge", 26: "parry", 27: "armor",
         28: "barmor", 29: "hp", 30: "mana", 31: "mp5", 32: "rar", 33: "rfi", 34: "rfr", 35: "rna", 36: "rsh",
         37: "phys", 39: "hp5"}
CLASS_IDS = {1: "Warrior", 2: "Paladin", 3: "Hunter", 4: "Rogue", 5: "Priest", 7: "Shaman", 8: "Mage", 9: "Warlock",
             11: "Druid"}
FAMILIES = {3: "Mage", 4: "Warrior", 5: "Warlock", 6: "Priest", 7: "Druid", 8: "Rogue", 9: "Hunter", 10: "Paladin",
            11: "Shaman"}  # SpellClassOptions family
RANKS = {"Apprentice": 75, "Journeyman": 150, "Expert": 225, "Artisan": 300}  # profession rank: its skill cap
PRIMARY = ("Alchemy", "Blacksmithing", "Enchanting", "Engineering", "Leatherworking", "Tailoring", "Mining", "Herbalism",
           "Skinning")
CITY_SIDE = {1453: 1, 1455: 1, 1457: 1, 1454: 2, 1456: 2, 1458: 2}
PHASE = 1  # content phase the game is in; items of later phases are never suggested
HOLIDAYS = {22, 364, 366, 368, 369}  # QuestSort: Seasonal, Darkmoon Faire, Lunar Festival, Invasion, Midsummer
MAPS = {1411: "Durotar", 1412: "Mulgore", 1413: "The Barrens", 1414: "Kalimdor", 1415: "Eastern Kingdoms",
        1416: "Alterac Mountains", 1417: "Arathi Highlands", 1418: "Badlands", 1419: "Blasted Lands",
        1420: "Tirisfal Glades", 1421: "Silverpine Forest", 1422: "Western Plaguelands", 1423: "Eastern Plaguelands",
        1424: "Hillsbrad Foothills", 1425: "The Hinterlands", 1426: "Dun Morogh", 1427: "Searing Gorge",
        1428: "Burning Steppes", 1429: "Elwynn Forest", 1430: "Deadwind Pass", 1431: "Duskwood", 1432: "Loch Modan",
        1433: "Redridge Mountains", 1434: "Stranglethorn Vale", 1435: "Swamp of Sorrows", 1436: "Westfall",
        1437: "Wetlands", 1438: "Teldrassil", 1439: "Darkshore", 1440: "Ashenvale", 1441: "Thousand Needles",
        1442: "Stonetalon Mountains", 1443: "Desolace", 1444: "Feralas", 1445: "Dustwallow Marsh", 1446: "Tanaris",
        1447: "Azshara", 1448: "Felwood", 1449: "Un'Goro Crater", 1450: "Moonglade", 1451: "Silithus",
        1452: "Winterspring", 1453: "Stormwind City", 1454: "Orgrimmar", 1455: "Ironforge", 1456: "Thunder Bluff",
        1457: "Darnassus", 1458: "Undercity", 1459: "Alterac Valley", 2482: "Mount Hyjal", 2521: "Zephras Isle",
        2548: "Riverglades", 2652: "Shen'dralas"}
# Where each instance's entrance is, and the side whose city it is in
WHERE = {"Ragefire Chasm": ("Orgrimmar", 2), "Hall of Thanes": ("Ironforge", 1),
         "Ruins of Lordaeron": ("Tirisfal Glades", 0), "Wailing Caverns": ("The Barrens", 0),
         "Deadmines": ("Westfall", 0), "Shadowfang Keep": ("Silverpine Forest", 0),
         "Blackfathom Deeps": ("Ashenvale", 0), "Stormwind Stockades": ("Stormwind City", 1),
         "Excavation Site: Wetlands": ("Wetlands", 0), "City of Dalaran": ("Alterac Mountains", 0),
         "Gnomeregan": ("Dun Morogh", 0), "Razorfen Kraul": ("The Barrens", 0), "Razorfen Downs": ("The Barrens", 0),
         "Scarlet Monastery": ("Tirisfal Glades", 0), "The Drowned City": ("Stranglethorn Vale", 0),
         "Krol'dok Stronghold": ("Riverglades", 0), "Uldaman": ("Badlands", 0), "Zul'Farrak": ("Tanaris", 0),
         "Maraudon": ("Desolace", 0), "Alcaz Prison": ("Dustwallow Marsh", 0), "Sunken Temple": ("Swamp of Sorrows", 0),
         "Blackrock Depths": ("Blackrock Mountain", 0), "Lower Blackrock Spire": ("Blackrock Mountain", 0),
         "Upper Blackrock Spire": ("Blackrock Mountain", 0), "Dire Maul": ("Feralas", 0), "Blackmaw Hold": ("Azshara", 0),
         "Scholomance": ("Western Plaguelands", 0), "Stratholme": ("Eastern Plaguelands", 0),
         "The Shaper's Terrace": ("Un'Goro Crater", 0), "Hyjal Summit": ("Mount Hyjal", 0),
         "Onyxia's Lair": ("Dustwallow Marsh", 0), "The Barrow Deeps": ("Mount Hyjal", 0)}


def load(src):
    def read(name):
        if src:
            with open(os.path.join(src, name), encoding="utf-8") as f:
                return f.read()
        print("Downloading", FILES[name])
        with urllib.request.urlopen(FILES[name], timeout=120) as r:
            return r.read().decode("utf-8")
    return {n: json.loads(read(n)) if n.endswith(".json") else read(n) for n in FILES}


def load_eg(src, name):
    """One EG Link dataset of every live game build, oldest first. With --src: DIR/eg-link/<build>/<name>.json"""
    if src:
        root = os.path.join(src, "eg-link")
        paths = [os.path.join(root, b, name + ".json") for b in sorted(os.listdir(root))]
        for p in filter(os.path.exists, paths):
            with open(p, encoding="utf-8") as f:
                yield json.load(f)
        return
    if not hasattr(load_eg, "index"):
        with urllib.request.urlopen(EG + "index.json", timeout=120) as r:
            load_eg.index = json.load(r)["products"]["wowf"]
    for build in sorted(b for b, sets in load_eg.index.items() if name in sets):
        print("Downloading EG Link", build, name)
        with urllib.request.urlopen(f"{EG}wowf/{build}/{name}.json", timeout=300) as r:
            yield json.load(r)


def class_rules(ts):
    """{class: {armor: [types], weapons: [[type, two-hand too]], ranged: [types]}}, by wowsims' enum names."""
    def block(name):
        body = re.search(name + r"[^=]*= \{(.*?)\n\};", ts, re.S).group(1)
        return dict(re.findall(r"\[Class\.Class(\w+)\]: \[(.*?)\],\n", body + "\n"))
    armor, weapons, ranged = block("CLASS_ARMOR_TYPES"), block("CLASS_WEAPON_TYPES"), block("CLASS_RANGED_WEAPON_TYPES")
    enum = {"Axe": 1, "Dagger": 2, "Fist": 3, "Mace": 4, "OffHand": 5, "Polearm": 6, "Shield": 7, "Staff": 8, "Sword": 9}
    armors = {"Cloth": 1, "Leather": 2, "Mail": 3, "Plate": 4}
    shots = {"Bow": 1, "Crossbow": 2, "Gun": 3, "Thrown": 4, "Wand": 5, "Idol": 6, "Libram": 7, "Totem": 8}
    out = {}
    for c in CLASS_IDS.values():
        out[c] = {"armor": sorted(armors[a] for a in re.findall(r"ArmorType\.ArmorType(\w+)", armor[c])),
                  "weapons": {enum[w]: two == "true" for w, two in
                              re.findall(r"WeaponType\.WeaponType(\w+), canUseTwoHand: (\w+)", weapons[c])},
                  "ranged": sorted(shots[r] for r in re.findall(r"RangedWeaponType\.RangedWeaponType(\w+)", ranged[c]))}
    return out


def make_items(db, leftover):
    items = {}
    for it in leftover["items"] + db["items"]:
        if not it.get("type"):
            continue
        scale = it["scalingOptions"]["0"]
        row = {"id": it["id"], "n": it["name"], "q": it.get("quality", 0), "il": scale.get("ilvl", 0),
               "rl": it.get("reqLvl", 0), "t": it["type"]}
        for key, short in (("armorType", "a"), ("weaponType", "w"), ("handType", "h"), ("rangedWeaponType", "r"),
                           ("classAllowlist", "c"), ("factionRestriction", "f"), ("bindType", "b")):
            if it.get(key):
                row[short] = it[key]
        if it.get("phase", 1) > PHASE:
            row["ph"] = it["phase"]  # not in the game yet
        if it.get("unique"):
            row["u"] = 1
        if it.get("randomSuffixOptions"):
            row["rs"] = 1
        if it.get("itemEffects") or it.get("pseudoStats"):
            row["fx"] = 1
        st = {STATS[int(k)]: round(v, 2) for k, v in scale.get("stats", {}).items() if int(k) in STATS and v}
        if st:
            row["st"] = st
        if scale.get("weaponDamageMax"):
            row["d"] = [scale.get("weaponDamageMin", 0), scale["weaponDamageMax"], it.get("weaponSpeed", 0),
                        round(scale.get("unroundedDps", 0), 1)]
        items[it["id"]] = row
    return items


def make_quests(data, items):
    quests, zones = {int(k): v for k, v in data["quests"].items()}, data["zones"]

    def place(ref):
        kind, rid = ref[0], ref[1:]
        if kind == "i":
            return {"n": data["items"].get(rid, {}).get("name", "an item"), "k": "item"}
        rec = data["npcs" if kind == "n" else "objects"].get(rid)
        if not rec:
            return None
        out = {"n": rec["name"]}
        if rec.get("place"):
            m, x, y = rec["place"]
            out["p"] = [MAPS.get(m, ""), round(x * 100, 1), round(y * 100, 1)]
        if "instance" in rec:
            out["i"] = rec["instance"]
        return out

    def rewards(q):
        out = [[i, 1] for i, _ in q.get("choices", []) if i in items]
        return out + [[i, 0] for i, _ in q.get("rewards", []) if i in items]

    keep, todo = set(), [i for i, q in quests.items() if rewards(q)]
    while todo:  # a quest with gear, and every quest needed before it
        i = todo.pop()
        if i in keep or i not in quests:
            continue
        keep.add(i)
        todo += quests[i].get("requires", []) + quests[i].get("requires_any", [])
    out = []
    for i in sorted(keep):
        q = quests[i]
        zone = zones.get(str(q.get("zone")), {})
        row = {"id": i, "n": q["title"], "l": q.get("level", 0), "m": q.get("min_level", 0)}
        name = zone.get("name") or data["categories"].get(str(q.get("category")), {}).get("name")
        if zone.get("parent"):
            name = zones.get(str(zone["parent"]), {}).get("name", name)
        giver = next((p for p in map(place, q.get("starts", [])) if p), None)
        for key, val in (("z", name), ("s", q.get("side")), ("r", q.get("races")), ("c", q.get("classes")),
                         ("k", q.get("kind")), ("i", q.get("instances")), ("g", giver), ("rq", q.get("requires")),
                         ("ra", q.get("requires_any")), ("gear", rewards(q)),
                         ("ev", 1 if q.get("category") in HOLIDAYS else 0)):
            if val:
                row[key] = val
        out.append(row)
    return out


def make_dungeons(data, items):
    out = []
    for x in data["instances"]:
        where, side = next((v for k, v in WHERE.items() if x["name"].startswith(k)), ("", 0))
        bosses = []
        for b in x["bosses"]:
            loot = [[i, c] for i, c in b["loot"] if i in items]
            if loot:
                bosses.append({"n": b["name"], "k": b["kind"], "seen": b.get("seen", 0), "loot": loot})
        out.append({"n": x["name"], "k": x["kind"], "min": x["min"], "max": x["max"], "size": max(x.get("sizes") or [0]),
                    "map": x["map"], "w": where, "side": side, "b": bosses})
    return out


def make_crafts(data, items):
    out = []
    for p in data["professions"]:
        for r in p["recipes"]:
            if r.get("item") in items:
                out.append([r["item"], p["name"], r.get("skill", 0), 1 if "trainer" in r or r.get("auto") else 0, r["name"]])
    return out


def latin(name):
    return all(ord(c) < 0x250 or 0x2010 <= ord(c) <= 0x2030 for c in name)  # some players' games are Korean


def read_trainers(src):
    """({npc: {n, p, side, spells, ranks}} from every trainer window players opened, {npc: side} of everyone)"""
    out, sides = {}, {}
    for data in load_eg(src, "trainers"):
        for npc, t in data["trainers"].items():
            row = out.setdefault(int(npc), {"n": "", "p": None, "side": 0, "spells": {}, "ranks": {}})
            if latin(t["name"]):
                row["n"] = t["name"]
            if t.get("positions"):
                p = t["positions"][0]
                row["p"] = [p["uiMap"], round(p["mapX"] * 100, 1), round(p["mapY"] * 100, 1)]
            for s in t["services"].values():
                cost = max(s.get("costs", {}).values(), default=0)  # the price without a reputation discount
                rank = s["name"].split(" ")[0]
                if t["trainerType"] == 0:
                    old = row["spells"].get(s["spellId"], [0, 0])
                    row["spells"][s["spellId"]] = [max(old[0], s["level"]), max(old[1], cost)]
                elif s.get("step") and rank in RANKS and latin(s.get("skill") or ""):
                    if s.get("skill"):
                        old = row["ranks"].get((s["skill"], rank), [0, 0, 0])
                        row["ranks"][s["skill"], rank] = [s.get("skillRank", 0), max(old[1], s["level"]), max(old[2], cost)]
    for data in load_eg(src, "npcs"):
        for npc, n in data["npcs"].items():
            if n.get("side") in ("Alliance", "Horde"):
                sides[int(npc)] = 1 if n["side"] == "Alliance" else 2
            if int(npc) in out and n.get("name") and latin(n["name"]):
                out[int(npc)]["n"] = n["name"]
    for npc, t in out.items():
        t["side"] = CITY_SIDE.get(t["p"][0] if t["p"] else 0) or sides.get(npc, 0)
    return out, sides


def spot(t):
    """[name, side, zone, x, y]"""
    p = t["p"]
    name = t["n"] or "a trainer"  # only players with a Korean game met this one
    return [name, t["side"], MAPS.get(p[0], ""), p[1], p[2]] if p else [name, t["side"]]


def read_spells(go):
    """{id: {n, rank, level, family, cast, mana, heal: [base, per level, until level, healing power share]}}"""
    out = {}
    for block in re.split(r"\n\t(?=\{ID: )", go):
        m = re.match(r'\{ID: (\d+), Name: "((?:[^"\\]|\\.)*)"(?:, Rank: "Rank (\d+)")?', block)
        if not m:
            continue
        head = block.split("\n", 1)[0]

        def num(key, text=head):
            x = re.search(r"\b" + key + r": (-?[\d.]+)", text)
            return float(x.group(1)) if x else 0
        row = {"n": m.group(2), "r": int(m.group(3) or 0), "l": int(num("SpellLevel")), "f": int(num("Family"))}
        base = growth = share = 0
        for e in re.findall(r"\n\t\t\t(\{ID: .*)", block):
            if "Type: dbcenums.E_HEAL," in e or "Aura: dbcenums.A_PERIODIC_HEAL," in e:
                ticks = num("DurationMs") / num("PeriodMs", e) if "PERIODIC" in e and num("PeriodMs", e) else 1
                base += num("BasePoints", e) * ticks
                growth += num("PPL", e) * ticks
                share += num("SPCoef", e) * ticks
        cost = re.search(r"Powers: \[\]Power\{\{Cost: (\d+)\}", block)
        if base and share and cost:
            row["h"] = [round(base, 1), round(growth, 2), int(num("BaseLevel")), int(num("MaxLevel")), round(share, 3),
                        int(cost.group(1)), num("CastTimeMs") / 1000]
        out[int(m.group(1))] = row
    return out


def make_spells(trainers, info):
    classes = {}
    for cls in FAMILIES.values():
        classes[cls] = {"trainers": [], "spells": []}
    seen, full = defaultdict(Counter), Counter()
    best = {}
    for t in trainers.values():
        fam = Counter(info[i]["f"] for i in t["spells"] if i in info)
        if len(t["spells"]) < 90 or not fam:
            continue  # weapon masters, pet, portal and riding trainers, and starting areas' trainers
        cls = FAMILIES.get(Counter({k: v for k, v in fam.items() if k}).most_common(1)[0][0])
        full[cls] += 1
        if t["p"]:
            classes[cls]["trainers"].append(spot(t))
        for i, (level, cost) in t["spells"].items():
            seen[cls][i] += 1
            old = best.get(i, [0, 0])
            best[i] = [max(old[0], level), max(old[1], cost)]
    for cls, count in seen.items():
        taught = {(info[i]["n"], info[i]["r"]) for i in count if i in info}
        for i, n in count.items():
            if i not in info:
                continue
            s, level = info[i], best[i][0] or info[i]["l"]
            if not best[i][0] and s["n"] == "Slam":
                continue  # old ranks trainers list but no longer teach by level
            # only for a character that already has it: a race's or a talent's spell
            gated = n < full[cls] / 2 or (s["r"] > 1 and (s["n"], 1) not in taught)
            classes[cls]["spells"].append([i, s["n"], s["r"], level, best[i][1], int(gated)])
        classes[cls]["spells"].sort(key=lambda s: (s[3], s[1], s[2]))
    heals = {}
    for cls, count in seen.items():
        names = {info[i]["n"] for i in count if i in info and "h" in info[i]}
        for i, s in sorted(info.items()):
            if s["n"] in names and FAMILIES.get(s["f"]) == cls and "h" in s and s["r"] and (i in count or s["r"] == 1):
                heals.setdefault(cls, {}).setdefault(s["n"], {}).setdefault(s["r"], [i] + s["h"])
    return {"classes": classes, "heals": heals, "rotations": make_rotations(info, classes)}


def make_rotations(info, classes):
    """rotations.json plus, per class, {spell: [id, level]}. The level is 0 if no trainer teaches it (a talent)."""
    with open(os.path.join(HERE, "rotations.json"), encoding="utf-8") as f:
        guides = json.load(f)
    # not from a trainer, but not talents either: class quests, and what comes with a form
    quest = {"Bear Form": 10, "Maul": 10, "Cat Form": 20, "Claw": 20, "Prowl": 20, "Rip": 20, "Sunder Armor": 10, "Searing Totem": 10}
    start = {(FAMILIES.get(s["f"]), s["n"]): i for i, s in info.items() if s["r"] == 1 and s["l"] == 1}  # known from level 1
    needs = {}
    for cls, specs in guides.items():
        steps = [s for spec in specs.values() for part in spec.values() if isinstance(part, list) for s in part]
        table = needs[cls] = {}
        for name in sorted({s["s"] for s in steps} | {s["u"] for s in steps if "u" in s}):
            taught = [s for s in classes[cls]["spells"] if s[1] == name]
            open_to_all = [s for s in taught if not s[5]]
            if name == "Shoot":
                table[name] = [5019, 1]
            elif open_to_all:
                first = min(open_to_all, key=lambda s: s[3])
                table[name] = [first[0], first[3]]
            elif (cls, name) in start:
                table[name] = [start[cls, name], 1]
            else:
                ids = [s[0] for s in taught] or [i for i, s in sorted(info.items()) if s["n"] == name and FAMILIES.get(s["f"]) == cls]
                if not ids:
                    raise SystemExit(f"rotations.json: {cls} has no spell called {name}")
                table[name] = [ids[0], quest.get(name, 0)]
    return {"guides": guides, "needs": needs}


def make_nodes(src):
    """{item: zones players gathered it in from herbs and veins, most first}"""
    zones = defaultdict(Counter)
    for data in load_eg(src, "loot"):
        for key, s in data["sources"].items():
            if re.match(r"object:\d+\|spell:", key):
                for item, x in s.get("items", {}).items():
                    if x.get("chance", 0) < 0.4:  # a chance find in a chest, not what grows there
                        continue
                    zones[int(item)].update(p["uiMap"] for p in s.get("positions", []))
    return {i: [MAPS[m] for m, n in c.most_common(12) if m in MAPS and m not in (1414, 1415) and n > 1][:5]
            for i, c in zones.items()}


def make_professions(data, trainers, sides, nodes, kb):
    sell = {i["id"]: i.get("sell_price_copper") or 0 for i in kb}
    vendor = {int(i): p for i, p in data["vendor_prices"].items()}
    npcs, quests = data["npcs"], data["quests"]

    def at(rec, npc=0):
        p = rec.get("place")
        return [MAPS.get(p[0], ""), round(p[1] * 100, 1), round(p[2] * 100, 1),
                CITY_SIDE.get(p[0]) or sides.get(npc, 0)] if p else []

    def sources(item):
        out = []
        for s in data["recipe_items"].get(str(item), []):
            if s[0] == "v" and str(s[1]) in npcs:
                out.append(["vendor", npcs[str(s[1])]["name"], *(at(npcs[str(s[1])], s[1]) or ["", 0, 0, sides.get(s[1], 0)])])
            elif s[0] == "q" and str(s[1]) in quests:
                q = quests[str(s[1])]
                out.append(["quest", q["title"], "", 0, 0, q.get("side", 0), s[1], q.get("level", 0)])
            elif s[0] in "do":
                rec = (npcs if s[0] == "d" else data["objects"]).get(str(s[1]))
                if rec:
                    place = data["instances"].get(rec.get("instance"), {}).get("name")
                    out.append(["drop", rec["name"], *(at(rec) or [place or "", 0, 0, 0]), s[2] if len(s) > 2 else 0])
        for inst, _ in data["recipe_instances"].get(str(item), []):
            out.append(["drop", "enemies", data["instances"].get(inst, {}).get("name", ""), 0, 0, 0, 0])
        return sorted(out, key=lambda x: ("vendor", "quest", "drop").index(x[0]))[:8]

    ranks = defaultdict(dict)
    for t in trainers.values():
        for (prof, rank), (skill, level, cost) in t["ranks"].items():
            r = ranks[prof].setdefault(rank, {"n": rank, "s": skill, "l": level, "c": cost, "cap": RANKS[rank], "at": []})
            r["l"], r["c"] = max(r["l"], level), max(r["c"], cost)
            if t["p"]:
                r["at"].append(spot(t))
    for prof in ranks.values():  # some rows never showed the level; it is the same for every profession
        for r in prof.values():
            r["l"] = r["l"] or max(p[r["n"]]["l"] for p in ranks.values() if r["n"] in p)
    for name in PRIMARY:  # a rank whose trainer nobody recorded yet: same terms as the other professions
        for rank in ("Expert", "Artisan"):
            like = next(p[rank] for p in ranks.values() if rank in p)
            ranks[name].setdefault(rank, {**like, "at": []})
    used, profs = set(), []
    for p in data["professions"]:
        recipes = []
        for r in p["recipes"]:
            if not r.get("grey") or not r.get("reagents"):
                continue
            row = {"id": r["spell"], "n": r["name"], "s": r["skill"], "y": r["yellow"], "g": r["grey"], "re": r["reagents"]}
            if any(str(i) not in data["items"] or not data["items"][str(i)].get("name") for i, _ in r["reagents"]):
                continue  # needs an item that is not in the game
            for key, val in (("i", r.get("item")), ("m", r.get("made")), ("a", int(bool(r.get("auto")))),
                             ("src", sources(r["recipe_item"]) if r.get("recipe_item") else None),
                             ("ri", r.get("recipe_item"))):
                if val:
                    row[key] = val
            if "trainer" in r:
                row["t"] = r["trainer"]
            used.update(i for i, _ in r["reagents"])
            if r.get("item"):
                used.add(r["item"])
            recipes.append(row)
        teach = [[npcs[str(i)]["name"], at(npcs[str(i)], i)[3], *at(npcs[str(i)])[:3]] for i in p["trainers"] if str(i) in npcs and "place" in npcs[str(i)]]
        profs.append({"n": p["name"], "ranks": sorted(ranks.pop(p["name"], {}).values(), key=lambda r: r["cap"]),
                      "teach": teach, "recipes": recipes})
    for name in sorted(ranks):  # gathering: no recipes, only ranks
        profs.append({"n": name, "ranks": sorted(ranks[name].values(), key=lambda r: r["cap"]), "teach": [], "recipes": []})
    items = {}
    for i in sorted(used):
        rec = data["items"].get(str(i), {})
        if not rec.get("name"):
            continue
        row = {"n": rec["name"], "q": rec.get("quality", 1)}
        for key, val in (("v", sell.get(i)), ("b", vendor.get(i)), ("z", nodes.get(i))):
            if val:
                row[key] = val
        items[i] = row
    return {"professions": profs, "items": items}


def write(name, rows):
    path = os.path.join(OUT, name)
    with open(path, "w", encoding="utf-8") as f:
        if isinstance(rows, list):  # one record per line
            f.write("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows) + "\n]\n")
        else:
            json.dump(rows, f, ensure_ascii=False, **({"indent": 1} if name == "rules.json" else {"separators": (",", ":")}))
    print(f"{name}: {len(rows)} records, {os.path.getsize(path) / 1e6:.2f} MB")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", help="folder that already holds " + ", ".join(FILES))
    folder = ap.parse_args().src
    src = load(folder)
    os.makedirs(OUT, exist_ok=True)
    items = make_items(src["db.json"], src["leftover_db.json"])
    quests, dungeons = make_quests(src["quests.json"], items), make_dungeons(src["loot.json"], items)
    if len(items) < 9000 or len(quests) < 800 or len(dungeons) < 30:
        raise SystemExit("A source shrank a lot; not writing the data")
    trainers, sides = read_trainers(folder)
    spells = make_spells(trainers, read_spells(src["spells.go"]))
    professions = make_professions(src["professions.json"], trainers, sides, make_nodes(folder), src["kb_items.json"])
    if any(len(c["spells"]) < 80 for c in spells["classes"].values()) or sum(len(p["recipes"]) for p in professions["professions"]) < 1800:
        raise SystemExit("Trainer or recipe data shrank a lot; not writing the data")
    write("items.json", [items[i] for i in sorted(items)])
    write("quests.json", quests)
    write("dungeons.json", dungeons)
    write("crafts.json", make_crafts(src["professions.json"], items))
    write("spells.json", spells)
    write("professions.json", professions)
    with open(os.path.join(HERE, "weights.json"), encoding="utf-8") as f:
        weights = json.load(f)
    write("rules.json", {"build": src["loot.json"]["build"], "classes": class_rules(src["capabilities.ts"]), "weights": weights})


if __name__ == "__main__":
    main()
