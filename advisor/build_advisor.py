"""Build the data files for the gear advisor page (advisor/index.html) into advisor/data/.

    python advisor/build_advisor.py              # download the sources and build
    python advisor/build_advisor.py --src DIR    # use files already in DIR

Sources, all built from the live WoW Forever game, not Classic:
  * github.com/wowsims/forever (MIT): item stats, including items hidden in the client tables,
    and which weapons and armor each class can use
  * github.com/Danpiel/foreverdata (MIT, partly EG Link data by Efficient Games, CC BY 4.0):
    dungeon loot with the drop chances players saw, quests with their chains, recipes
"""
import argparse
import json
import os
import re
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "data")
WS = "https://raw.githubusercontent.com/wowsims/forever/master/"
FD = "https://raw.githubusercontent.com/Danpiel/foreverdata/main/"
FILES = {
    "db.json": WS + "assets/database/db.json",
    "leftover_db.json": WS + "assets/database/leftover_db.json",
    "capabilities.ts": WS + "ui/sim/player/classes/capabilities_auto_gen.ts",
    "loot.json": FD + "loot.json",
    "quests.json": FD + "quests.json",
    "professions.json": FD + "professions.json",
}
# Stat numbers of wowsims' proto/common.proto (enum Stat)
STATS = {0: "str", 1: "agi", 2: "sta", 3: "int", 4: "heal", 5: "sp", 6: "spar", 7: "spfi", 8: "spfr", 9: "spho",
         10: "spna", 11: "spsh", 12: "pen", 13: "spi", 14: "ap", 15: "rap", 16: "fap", 17: "hit", 18: "crit",
         19: "haste", 20: "arp", 21: "exp", 22: "def", 23: "block", 24: "bv", 25: "dodge", 26: "parry", 27: "armor",
         28: "barmor", 29: "hp", 30: "mana", 31: "mp5", 32: "rar", 33: "rfi", 34: "rfr", 35: "rna", 36: "rsh",
         37: "phys", 39: "hp5"}
CLASS_IDS = {1: "Warrior", 2: "Paladin", 3: "Hunter", 4: "Rogue", 5: "Priest", 7: "Shaman", 8: "Mage", 9: "Warlock",
             11: "Druid"}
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
    return {n: read(n) if n.endswith(".ts") else json.loads(read(n)) for n in FILES}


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
                out.append([r["item"], p["name"], r.get("skill", 0), 1 if r.get("trainer") or r.get("auto") else 0])
    return out


def write(name, rows):
    path = os.path.join(OUT, name)
    with open(path, "w", encoding="utf-8") as f:
        if isinstance(rows, list):  # one record per line
            f.write("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows) + "\n]\n")
        else:
            json.dump(rows, f, ensure_ascii=False, indent=1)
    print(f"{name}: {len(rows)} records, {os.path.getsize(path) / 1e6:.2f} MB")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", help="folder that already holds " + ", ".join(FILES))
    src = load(ap.parse_args().src)
    os.makedirs(OUT, exist_ok=True)
    items = make_items(src["db.json"], src["leftover_db.json"])
    quests, dungeons = make_quests(src["quests.json"], items), make_dungeons(src["loot.json"], items)
    if len(items) < 9000 or len(quests) < 800 or len(dungeons) < 30:
        raise SystemExit("A source shrank a lot; not writing the data")
    write("items.json", [items[i] for i in sorted(items)])
    write("quests.json", quests)
    write("dungeons.json", dungeons)
    write("crafts.json", make_crafts(src["professions.json"], items))
    with open(os.path.join(HERE, "weights.json"), encoding="utf-8") as f:
        weights = json.load(f)
    write("rules.json", {"build": src["loot.json"]["build"], "classes": class_rules(src["capabilities.ts"]), "weights": weights})


if __name__ == "__main__":
    main()
