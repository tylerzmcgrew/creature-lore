/**
 * What each game system's creatures are made of, and how its characters make a knowledge check.
 *
 * entries(actor) lists the parts of a creature's stat block a player can learn, each one
 *   { key, group, name, img?, icon?, html: () => Promise<string> }
 * The name is always shown; html() is what it says, shown once it is learned.
 *
 * The check that learns a part: kinds() names the kinds of part (each statistic, each group of features), checks
 * says which check learns each kind by default ("type": the knowledge the creature's type calls for, "best": the
 * character's highest knowledge check, or any check of skills()). The GM changes these in the settings and per part.
 */
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const loc = key => game.i18n.localize(`CREATURELORE.${key}`);
const text = async (html, doc) => {
  const TE = foundry.applications.ux.TextEditor.implementation;
  return TE.enrichHTML(html || `<p><em>${esc(loc("NoText"))}</em></p>`, { secrets: false, relativeTo: doc, rollData: doc?.getRollData?.() ?? {}, lookupObject: doc, autoLink: true });
};
const list = items => items.filter(Boolean).length ? `<ul class="cl-list">${items.filter(Boolean).map(i => `<li>${i}</li>`).join("")}</ul>` : `<p><em>${esc(loc("None"))}</em></p>`;
const signed = n => (Number(n) >= 0 ? `+${Number(n)}` : `${Number(n)}`);

// ---------------------------------------------------------------- DC20

const DC20_SKILLS = ["awa", "acr", "ani", "ath", "inf", "inm", "ins", "inv", "med", "ste", "sur", "tri"];
const DC20_TYPE_SKILL = { aberration: "occ", beast: "nat", celestial: "rel", construct: "arc", dragon: "his", elemental: "arc", fey: "occ", fiend: "occ", giant: "his", humanoid: "his", monstrosity: "nat", ooze: "nat", plant: "nat", undead: "occ" };

const dc20 = {
  id: "dc20rpg",
  dcFormula: "10",
  extraPer5: true, // Analyze Creature: each 5 over the DC teaches one more statistic
  /** The checks a part can ask for: the knowledge trades, then the skills (Medicine, Awareness...). */
  skills(actor) {
    const label = (k, kind) => { const l = actor?.system?.[kind]?.[k]?.label; return l ? game.i18n.localize(l) : game.i18n.localize(`dc20rpg.${kind}.${k}`); };
    return Object.fromEntries([...this.knowledge.map(k => [k, label(k, "trades")]), ...DC20_SKILLS.map(k => [k, label(k, "skills")])]);
  },
  knowledge: ["arc", "his", "nat", "occ", "rel"],
  modifier(actor, key) {
    const n = actor?.getRollData?.()?.allSkills?.[key] ?? actor?.system?.skills?.[key]?.modifier ?? actor?.system?.trades?.[key]?.modifier;
    return Number(n) || 0;
  },
  kinds: () => ({ "stat-def": loc("D.Defenses"), "stat-hp": loc("D.Health"), "stat-attr": loc("D.Attributes"), "stat-move": loc("D.Movement"),
    "stat-res": loc("D.Resistances"), "stat-vul": loc("D.Vulnerabilities"), "stat-senses": loc("D.Senses"),
    attacks: loc("G.Attacks"), abilities: loc("G.Abilities"), spells: loc("G.Spells") }),
  checks: { "stat-hp": "med", attacks: "his", spells: "arc" },
  creatureType: actor => actor?.system?.details?.creatureType ?? "",
  defaultSkill(creature) { return DC20_TYPE_SKILL[String(this.creatureType(creature)).toLowerCase()] ?? "arc"; },
  async roll(actor, skill) {
    const r = await actor.roll(skill, "check");
    return r && typeof r.total === "number" ? { total: r.total } : null;
  },
  isCharacter: actor => actor?.type === "character",
  isCreature: actor => actor?.type === "npc",
  entries(actor) {
    const s = actor.system, out = [];
    const stat = (key, name, icon, html) => out.push({ key: `stat-${key}`, group: "stats", name, icon, html });
    stat("def", loc("D.Defenses"), "fa-solid fa-shield-halved", async () => list([
      `<b>${esc(s.defences?.precision?.label ?? "PD")}</b> ${esc(s.defences?.precision?.value)}`,
      `<b>${esc(s.defences?.area?.label ?? "AD")}</b> ${esc(s.defences?.area?.value)}`]));
    stat("hp", loc("D.Health"), "fa-solid fa-heart", async () => `<p><b>${esc(s.resources?.health?.max)}</b> ${esc(loc("D.HP"))}</p>`);
    stat("attr", loc("D.Attributes"), "fa-solid fa-dumbbell", async () => list([
      ...Object.entries(s.attributes ?? {}).filter(([k]) => ["mig", "agi", "int", "cha"].includes(k)).map(([k, v]) => `<b>${esc(v.label ?? k.toUpperCase())}</b> ${signed(v.value)}`),
      s.details?.prime != null ? `<b>${esc(loc("D.Prime"))}</b> ${signed(s.details.prime)}` : "",
      s.details?.combatMastery != null ? `<b>${esc(loc("D.Mastery"))}</b> ${signed(s.details.combatMastery)}` : ""]));
    stat("move", loc("D.Movement"), "fa-solid fa-person-walking", async () => list(Object.values(s.movement ?? {}).filter(m => Number(m?.value) > 0).map(m => `<b>${esc(game.i18n.localize(m.label))}</b> ${esc(m.value)}`)));
    const dmg = Object.values(s.damageReduction?.damageTypes ?? {});
    stat("res", loc("D.Resistances"), "fa-solid fa-shield", async () => list([
      ...dmg.filter(d => d.immune).map(d => `<b>${esc(d.label)}</b> ${esc(loc("D.Immune"))}`),
      ...dmg.filter(d => !d.immune && (d.resistance || Number(d.resist) > 0)).map(d => `<b>${esc(d.label)}</b> ${esc(loc("D.Resist"))}${Number(d.resist) > 0 ? ` (${esc(d.resist)})` : ""}`),
      ...["pdr", "edr", "mdr"].filter(k => s.damageReduction?.[k]?.active).map(k => `<b>${esc(s.damageReduction[k].label)}</b>`),
      Number(s.damageReduction?.flat) ? `<b>${esc(loc("D.Flat"))}</b> ${esc(s.damageReduction.flat)}` : "",
      ...Object.values(s.statusResistances ?? {}).filter(c => c.immunity).map(c => `<b>${esc(c.label)}</b> ${esc(loc("D.Immune"))}`),
      ...Object.values(s.statusResistances ?? {}).filter(c => !c.immunity && Number(c.resistance) > 0).map(c => `<b>${esc(c.label)}</b> ${esc(loc("D.Resist"))}`)]));
    stat("vul", loc("D.Vulnerabilities"), "fa-solid fa-heart-crack", async () => list([
      ...dmg.filter(d => d.vulnerability || Number(d.vulnerable) > 0).map(d => `<b>${esc(d.label)}</b>${Number(d.vulnerable) > 0 ? ` (${esc(d.vulnerable)})` : ""}`),
      ...Object.values(s.statusResistances ?? {}).filter(c => Number(c.vulnerability) > 0).map(c => `<b>${esc(c.label)}</b>`)]));
    stat("senses", loc("D.Senses"), "fa-solid fa-eye", async () => list(Object.values(s.senses ?? {}).filter(x => Number(x?.value) > 0).map(x => `<b>${esc(x.label)}</b> ${esc(x.value)}`)));
    for (const it of actor.items) {
      if (!["feature", "weapon", "spell", "maneuver", "infusion"].includes(it.type)) continue; // (not the basic actions every creature has)
      const attack = it.system?.actionType === "attack" || it.type === "weapon";
      out.push({ key: `item-${it.id}`, group: it.type === "spell" ? "spells" : attack ? "attacks" : "abilities", name: it.name, img: it.img, html: () => text(it.system?.description, it) });
    }
    return out;
  },
  groups: () => ({ stats: loc("G.Statistics"), attacks: loc("G.Attacks"), abilities: loc("G.Abilities"), spells: loc("G.Spells") })
};

// ---------------------------------------------------------------- D&D 5e

const DND_TYPE_SKILL = { aberration: "arc", beast: "nat", celestial: "rel", construct: "arc", dragon: "arc", elemental: "arc", fey: "arc", fiend: "rel", giant: "his", humanoid: "his", monstrosity: "nat", ooze: "nat", plant: "nat", undead: "rel" };
/** 5e keeps its languages in groups (standard, exotic...), each with children. */
const languageLabel = (key, cfg) => {
  for (const [k, v] of Object.entries(cfg ?? {})) {
    if (k === key) return typeof v === "string" ? v : v?.label;
    const found = v?.children && languageLabel(key, v.children);
    if (found) return found;
  }
  return null;
};
const setLabels = (set, cfg) => [...(set ?? [])].map(k => { const c = cfg?.[k]; return typeof c === "string" ? c : c?.label ?? k; });

const dnd5e = {
  id: "dnd5e",
  dcFormula: "10 + @details.cr",
  extraPer5: false,
  /** The checks a part can ask for: the knowledge skills first, then every other skill. */
  skills() {
    const all = CONFIG.DND5E?.skills ?? {}, label = k => game.i18n.localize(all[k]?.label ?? k);
    const rest = Object.keys(all).filter(k => !this.knowledge.includes(k)).sort((a, b) => label(a).localeCompare(label(b)));
    return Object.fromEntries([...this.knowledge, ...rest].map(k => [k, label(k)]));
  },
  knowledge: ["arc", "his", "inv", "nat", "rel"], // (the 2024 rules' Study action)
  modifier: (actor, key) => Number(actor?.system?.skills?.[key]?.total ?? actor?.system?.skills?.[key]?.mod) || 0,
  kinds: () => ({ "stat-ac": loc("E.AC"), "stat-hp": loc("E.HP"), "stat-speed": loc("E.Speed"), "stat-abil": loc("E.Abilities"),
    "stat-def": loc("E.Defenses"), "stat-senses": loc("E.Senses"), "stat-lang": loc("E.Languages"),
    traits: loc("G.Traits"), actions: loc("G.Actions"), bonus: loc("G.Bonus"), reactions: loc("G.Reactions"),
    legendary: loc("G.Legendary"), "stat-spells": loc("E.Spells") }),
  checks: { "stat-hp": "med", actions: "his", bonus: "his", reactions: "his", "stat-spells": "arc" },
  creatureType: actor => actor?.system?.details?.type?.value ?? "",
  defaultSkill(creature) { return DND_TYPE_SKILL[String(this.creatureType(creature)).toLowerCase()] ?? "arc"; },
  async roll(actor, skill) {
    const rolls = await actor.rollSkill({ skill });
    const r = Array.isArray(rolls) ? rolls[0] : rolls;
    return r && typeof r.total === "number" ? { total: r.total } : null;
  },
  isCharacter: actor => actor?.type === "character",
  isCreature: actor => actor?.type === "npc",
  entries(actor) {
    const s = actor.system, a = s.attributes ?? {}, t = s.traits ?? {}, C = CONFIG.DND5E ?? {}, out = [];
    const stat = (key, name, icon, html) => out.push({ key: `stat-${key}`, group: "stats", name, icon, html });
    stat("ac", loc("E.AC"), "fa-solid fa-shield-halved", async () => `<p><b>${esc(a.ac?.value)}</b>${a.ac?.calc === "natural" ? ` (${esc(loc("E.Natural"))})` : ""}</p>`);
    stat("hp", loc("E.HP"), "fa-solid fa-heart", async () => `<p><b>${esc(a.hp?.max)}</b>${a.hp?.formula ? ` (${esc(a.hp.formula)})` : ""}</p>`);
    stat("speed", loc("E.Speed"), "fa-solid fa-person-walking", async () => { const m = a.movement ?? {}, u = m.units ?? "ft";
      return list(["walk", "burrow", "climb", "fly", "swim"].filter(k => Number(m[k]) > 0).map(k => `<b>${esc(C.movementTypes?.[k]?.label ?? C.movementTypes?.[k] ?? k)}</b> ${esc(m[k])} ${esc(u)}${k === "fly" && m.hover ? ` (${esc(loc("E.Hover"))})` : ""}`)); });
    stat("abil", loc("E.Abilities"), "fa-solid fa-dumbbell", async () => list(Object.entries(s.abilities ?? {}).map(([k, v]) => `<b>${esc(C.abilities?.[k]?.abbreviation?.toUpperCase?.() ?? k.toUpperCase())}</b> ${esc(v.value)} (${signed(v.mod)})`)));
    stat("def", loc("E.Defenses"), "fa-solid fa-shield", async () => list([
      t.dr?.value?.size ? `<b>${esc(loc("E.Resist"))}</b> ${esc(setLabels(t.dr.value, C.damageTypes).join(", "))}` : "",
      t.di?.value?.size ? `<b>${esc(loc("E.Immune"))}</b> ${esc(setLabels(t.di.value, C.damageTypes).join(", "))}` : "",
      t.dv?.value?.size ? `<b>${esc(loc("E.Vulnerable"))}</b> ${esc(setLabels(t.dv.value, C.damageTypes).join(", "))}` : "",
      t.ci?.value?.size ? `<b>${esc(loc("E.CondImmune"))}</b> ${esc(setLabels(t.ci.value, C.conditionTypes).join(", "))}` : "",
      ...["dr", "di", "dv", "ci"].map(k => t[k]?.custom).filter(Boolean).map(c => esc(c))]));
    stat("senses", loc("E.Senses"), "fa-solid fa-eye", async () => { const se = a.senses ?? {}, r = se.ranges ?? se, u = se.units ?? "ft";
      return list([...["darkvision", "blindsight", "tremorsense", "truesight"].filter(k => Number(r[k]) > 0).map(k => `<b>${esc(C.senses?.[k]?.label ?? C.senses?.[k] ?? k)}</b> ${esc(r[k])} ${esc(u)}`), se.special ? esc(se.special) : "",
        s.skills?.prc ? `<b>${esc(loc("E.Passive"))}</b> ${esc(s.skills.prc.passive)}` : ""]); });
    stat("lang", loc("E.Languages"), "fa-solid fa-language", async () => list([...[...(t.languages?.value ?? [])].map(k => esc(game.i18n.localize(languageLabel(k, C.languages) ?? k))), t.languages?.custom ? esc(t.languages.custom) : ""]));
    const groupOf = it => {
      const type = it.system?.activities?.contents?.[0]?.activation?.type ?? it.system?.activation?.type ?? "";
      if (type === "bonus") return "bonus";
      if (type === "reaction") return "reactions";
      if (["legendary", "lair", "mythic"].includes(type)) return "legendary";
      if (type === "action" || it.type === "weapon") return "actions";
      return "traits";
    };
    const spells = [];
    for (const it of actor.items) {
      if (it.type === "spell") { spells.push(it); continue; }
      if (!["feat", "weapon"].includes(it.type)) continue; // (not armour, gear or loot)
      out.push({ key: `item-${it.id}`, group: groupOf(it), name: it.name, img: it.img, html: () => text(it.system?.description?.value, it) });
    }
    if (spells.length) out.push({ key: "stat-spells", group: "spells", name: loc("E.Spells"), icon: "fa-solid fa-wand-sparkles",
      html: async () => list(spells.sort((x, y) => (x.system.level ?? 0) - (y.system.level ?? 0)).map(sp => `<b>${esc(sp.name)}</b>${sp.system.level ? ` (${esc(loc("E.Level"))} ${sp.system.level})` : ` (${esc(loc("E.Cantrip"))})`}`)) });
    return out;
  },
  groups: () => ({ stats: loc("G.Statistics"), traits: loc("G.Traits"), actions: loc("G.Actions"), bonus: loc("G.Bonus"), reactions: loc("G.Reactions"), legendary: loc("G.Legendary"), spells: loc("G.Spells") })
};

// ---------------------------------------------------------------- any other system: names and descriptions only

const generic = {
  id: "generic", dcFormula: "10", extraPer5: false,
  skills: () => ({ flat: loc("Flat") }), knowledge: ["flat"], modifier: () => 0,
  kinds: () => ({ features: loc("G.Abilities") }), checks: {},
  creatureType: () => "", defaultSkill: () => "flat",
  async roll(actor) { const r = await new Roll("1d20").evaluate(); await r.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: loc("Flat") }); return { total: r.total }; },
  isCharacter: actor => actor?.hasPlayerOwner, isCreature: actor => !actor?.hasPlayerOwner,
  entries: actor => actor.items.map(it => ({ key: `item-${it.id}`, group: "features", name: it.name, img: it.img, html: () => text(it.system?.description?.value ?? it.system?.description, it) })),
  groups: () => ({ features: loc("G.Abilities") })
};

/** The kind of a part: a statistic is its own kind, a feature is of its group's kind. */
export const kindOf = entry => (entry.key.startsWith("stat-") ? entry.key : entry.group);

export const SYSTEM = () => ({ dc20rpg: dc20, dnd5e }[game.system.id] ?? generic);
