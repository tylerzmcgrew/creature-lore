/**
 * Creature Lore: the players learn a creature's stat block piece by piece.
 *
 * - The lore window lists every part of a creature: its statistics (defenses, health, movement...) and its features.
 *   Every part's name is always shown; what it does stays hidden until someone learns it.
 * - A player clicks a hidden part and makes a knowledge check against the creature's DC. On a success the part is
 *   revealed for the whole table, and it stays revealed: nobody has to check for it again. (In DC20, as with Analyze
 *   Creature, each 5 the check beats the DC by also reveals one more statistic.)
 * - What is known belongs to the creature (its actor in the sidebar), so every goblin shares what the party learned about goblins.
 * - The GM sees everything, can show or hide any part, set a creature's DC, and clear failed attempts.
 * - Each part is learned with its own check (D&D 5e: Medicine for hit points, History for attacks, Arcana for spells...),
 *   set per kind of part in the settings and per part by the GM; a check can also be the character's highest knowledge check.
 * Players open the window from the combat tracker (the book by an enemy's name), by double-clicking a creature's token,
 * from Darshyne's token menu, or with a key (L) for the token they target.
 */
import { SYSTEM, kindOf } from "./systems.js";
import { setupTooltips } from "./tooltips.js";

const MOD = "creature-lore";
const SOCKET = `module.${MOD}`;
const loc = (key, data) => (data ? game.i18n.format(`CREATURELORE.${key}`, data) : game.i18n.localize(`CREATURELORE.${key}`));
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const S = () => SYSTEM();

// ---------------------------------------------------------------- what is known

/** The actor a creature's lore is kept on: the sidebar actor its tokens come from. */
function baseActor(actor) {
  if (!actor) return null;
  return actor.isToken ? (game.actors.get(actor.id) ?? actor) : actor;
}
const lore = actor => baseActor(actor)?.getFlag(MOD, "lore") ?? {};
const isKnown = (actor, key) => !!lore(actor).revealed?.[key];

/** The creature's DC: the GM's own number for it, or the setting's formula worked out from its stat block. */
function creatureDC(actor) {
  const own = lore(actor).dc;
  if (Number.isFinite(own) && own > 0) return own;
  const formula = game.settings.get(MOD, "dcFormula") || S().dcFormula;
  try { return Math.max(1, Math.round(Roll.safeEval(Roll.replaceFormulaData(formula, actor.getRollData?.() ?? {}, { missing: "0" })))); }
  catch { return 10; }
}

/** Has this character already failed to learn this part (and may not try it again)? */
function triedAndFailed(creature, key, character) {
  const rule = game.settings.get(MOD, "retry");
  if (rule === "again" || !character) return false;
  const when = lore(creature).failed?.[key]?.[character.id];
  if (!when) return false;
  return rule === "never" || when === (game.combat?.id ?? "none");
}

// ---------------------------------------------------------------- which check learns a part

/** The check set for a part: the GM's own for this part, else the world's for its kind, else the system's. */
function checkOf(creature, entry) {
  const sys = S(), kind = kindOf(entry);
  return lore(creature).checks?.[entry.key] || game.settings.get(MOD, "checks")?.[kind] || sys.checks?.[kind] || "type";
}
/** The skill a check comes to for this creature and character ("type" and "best" worked out). */
function skillFor(check, creature, character) {
  const sys = S();
  if ( check === "type" ) return sys.defaultSkill(creature);
  if ( check === "best" ) {
    const keys = sys.knowledge.filter(k => k in sys.skills(character));
    return keys.reduce((best, k) => (sys.modifier(character, k) > sys.modifier(character, best) ? k : best), keys[0]);
  }
  return check;
}
/** What a check is called: "Medicine", "Nature (creature type)", "Highest knowledge check". */
function checkLabel(check, creature) {
  const sys = S(), skills = sys.skills();
  if ( check === "type" ) return loc("CheckByType", { skill: skills[sys.defaultSkill(creature)] ?? sys.defaultSkill(creature) });
  if ( check === "best" ) return loc("CheckBest");
  return skills[check] ?? check;
}
/** The choices of a check, for a select: by type, highest, then every check of the system. */
function checkOptions(selected, { blank } = {}) {
  const opt = (v, l) => `<option value="${esc(v)}" ${v === selected ? "selected" : ""}>${esc(l)}</option>`;
  const sys = S(), skills = sys.skills(), know = sys.knowledge.filter(k => k in skills);
  return [blank ? opt("", blank) : "", opt("type", loc("CheckTypeOption")), opt("best", loc("CheckBest")),
    `<optgroup label="${esc(loc("CheckKnowledge"))}">${know.map(k => opt(k, skills[k])).join("")}</optgroup>`,
    `<optgroup label="${esc(loc("CheckOther"))}">${Object.keys(skills).filter(k => !know.includes(k)).map(k => opt(k, skills[k])).join("")}</optgroup>`].join("");
}

/**
 * Change what is known about a creature (the GM's client does it; players ask through the socket).
 * change: { reveal: [keys], hide: [keys], failed: { key, characterId }, dc, clearFailed, all: "reveal"|"hide", check: { key, value } }
 */
async function applyChange(actorUuid, change, byUser) {
  const actor = baseActor(await fromUuid(actorUuid));
  if (!actor) return;
  const data = foundry.utils.deepClone(lore(actor));
  data.revealed ??= {}; data.failed ??= {};
  // (one write, nothing deleted: a hidden part is set to false and a cleared failure to null, so a player reading
  //  the creature in the middle of a change never sees it half-written)
  const user = byUser ?? game.user.id, now = Date.now(), learn = k => { if (!data.revealed[k]) data.revealed[k] = { by: user, at: now }; };
  if (change.all === "reveal") for (const e of S().entries(actor)) learn(e.key);
  if (change.all === "hide") for (const k of Object.keys(data.revealed)) data.revealed[k] = false;
  for (const k of change.reveal ?? []) learn(k);
  for (const k of change.hide ?? []) data.revealed[k] = false;
  if (change.failed) { (data.failed[change.failed.key] ??= {})[change.failed.characterId] = game.combat?.id ?? "none"; }
  if (change.clearFailed) for (const byChar of Object.values(data.failed)) for (const c of Object.keys(byChar ?? {})) byChar[c] = null;
  if ("dc" in change) data.dc = Number(change.dc) > 0 ? Number(change.dc) : null;
  if (change.check?.key) (data.checks ??= {})[change.check.key] = change.check.value || null;
  await actor.setFlag(MOD, "lore", data);
}

/** Ask the GM to make a change (or make it, if this is the GM). */
async function requestChange(actor, change) {
  const uuid = baseActor(actor).uuid;
  if (game.user.isGM) return applyChange(uuid, change);
  if (!game.users.activeGM) return ui.notifications.warn(loc("NoGM"));
  game.socket.emit(SOCKET, { type: "change", uuid, change, user: game.user.id });
}

// ---------------------------------------------------------------- telling the table what was learned

/** What the learned parts say, for the chat card: each one under its name, open (several: folded, click to open). */
async function learnedHtml(entries) {
  if (!game.settings.get(MOD, "chatText") || !entries.length) return "";
  const one = entries.length === 1, out = [];
  for (const e of entries) {
    const pic = e.img ? `<img src="${esc(e.img)}" alt="">` : `<i class="${esc(e.icon ?? "fa-solid fa-circle-question")}"></i>`;
    out.push(`<details class="cl-learned"${one ? " open" : ""}><summary>${pic}<b>${esc(e.name)}</b></summary><div class="cl-learned-text">${await e.html()}</div></details>`);
  }
  return out.join("");
}
/** The GM shows parts of a creature to the players: a chat card says so, with what they do. */
async function announceReveal(token, keys) {
  const actor = token.actor, entries = S().entries(actor).filter(e => keys.includes(e.key));
  if (!entries.length) return;
  const names = entries.map(e => `<b>${esc(e.name)}</b>`).join(", ");
  await ChatMessage.create({ speaker: { alias: loc("Speaker") },
    content: `<div class="cl-chat success"><i class="fa-solid fa-book-open"></i> ${loc("ChatRevealed", { creature: esc(token.name), parts: names })}${await learnedHtml(entries)}</div>` });
}

// ---------------------------------------------------------------- studying a creature

/** The characters this user can study with: their own character first, then any other they own that is on the scene. */
function myCharacters() {
  const out = [], add = a => { if (a && S().isCharacter(a) && a.isOwner && !out.includes(a)) out.push(a); };
  add(game.user.character);
  for (const t of canvas.tokens?.controlled ?? []) add(t.actor);
  if (!game.user.isGM) for (const a of game.actors) add(a);
  return out;
}

// ---------------------------------------------------------------- what a study costs in combat

/** Darshyne's Automation Suite, which keeps each combatant's actions (D&D 5e), or null. */
const das = () => (game.system.id === "dnd5e" && game.modules.get("dnd5e-combat")?.active ? game.modules.get("dnd5e-combat").api?.budget ?? null : null);

/** The turn of the combat this character is fighting in ("combat.round.turn"), or null outside combat. */
function turnKey(character) {
  const c = game.combat;
  if (!c?.started || !c.combatants.some(cb => baseActor(cb.actor)?.id === baseActor(character)?.id)) return null;
  return `${c.id}.${c.round}.${c.turn}`;
}

/**
 * What this character's next study costs: "free" or "action". Outside combat it is free; in combat, by the setting:
 * always free, one free check each turn then an action each, or an action each.
 */
function studyCost(character) {
  const rule = game.settings.get(MOD, "studyCost"), key = turnKey(character);
  if (!key || rule === "free") return "free";
  if (rule === "action") return "action";
  // the free check comes on the character's own turn, once
  const own = baseActor(game.combat.combatant?.actor)?.id === baseActor(character)?.id;
  return own && character.getFlag(MOD, "freeStudy") !== key ? "free" : "action";
}

/** The line in the study window saying what this check costs (nothing outside combat). */
function costNote(character) {
  if (!game.settings.get(MOD, "actionNote") || !turnKey(character)) return "";
  const rule = game.settings.get(MOD, "studyCost"), cost = studyCost(character), dc20 = S().id === "dc20rpg";
  const text = rule === "free" ? loc("CostFree")
    : cost === "free" ? loc(dc20 ? "CostFirstDC20" : "CostFirst")
    : loc(dc20 ? (rule === "action" ? "CostActionDC20" : "CostAgainDC20") : (rule === "action" ? "CostAction" : "CostAgain"));
  return `<p class="hint cl-cost"><i class="fa-solid ${cost === "free" ? "fa-gift" : "fa-hand"}"></i> ${esc(text)}</p>`;
}

/** Ask the GM to spend one of the character's actions (Darshyne's suite keeps them on the GM's side). */
async function spendAction(character) {
  if (!das()) return;
  if (game.user.isGM) return das().spend(character, "action");
  game.socket.emit(SOCKET, { type: "spend", uuid: character.uuid, user: game.user.id });
}

/** A player studies one hidden part of a creature: pick the character and the check, roll it, and tell the table. */
async function study(token, key) {
  const creature = token.actor, sys = S();
  const entry = sys.entries(creature).find(e => e.key === key);
  if (!entry || isKnown(creature, key)) return;
  const chars = myCharacters();
  if (!chars.length) return ui.notifications.warn(loc("NoCharacter"));
  const skills = sys.skills(chars[0]), check = checkOf(creature, entry), dc = creatureDC(creature), showDC = game.settings.get(MOD, "showDC");
  const choose = game.settings.get(MOD, "playerChoice");
  // the check the part asks for; with the setting on, the player may pick another
  const checkField = choose
    ? `<select name="skill">${checkOptions(check)}</select>`
    : `<input type="hidden" name="skill" value="${esc(check)}"><span class="cl-fixed-check">${esc(checkLabel(check, creature))}</span>`;
  const content = `
    <p>${esc(loc("StudyIntro", { part: entry.name, creature: token.name }))}</p>
    ${chars.length > 1 ? `<div class="form-group"><label>${esc(loc("Character"))}</label><select name="char">${chars.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></div>` : ""}
    <div class="form-group"><label>${esc(loc("Check"))}</label>${checkField}</div>
    ${showDC || game.user.isGM ? `<p class="hint">${esc(loc("DCIs", { dc }))}</p>` : ""}
    <div class="cl-cost-line">${costNote(chars[0])}</div>`;
  const pick = await foundry.applications.api.DialogV2.wait({
    window: { title: loc("StudyTitle", { creature: token.name }), icon: "fa-solid fa-book-open" }, classes: ["creature-lore-dialog"], content, rejectClose: false,
    // (with several characters, the cost line follows the one picked)
    render: (event, dialog) => { const el = dialog.element ?? dialog; el.querySelector?.('select[name="char"]')?.addEventListener("change", ev => {
      const c = chars.find(x => x.id === ev.target.value); el.querySelector(".cl-cost-line").innerHTML = c ? costNote(c) : ""; }); },
    buttons: [{ action: "roll", label: loc("Roll"), icon: "fa-solid fa-dice-d20", default: true, callback: (e, b) => ({ char: b.form.elements.char?.value, skill: b.form.elements.skill.value }) },
      { action: "cancel", label: loc("Cancel"), icon: "fa-solid fa-xmark", callback: () => null }]
  });
  if (!pick) return;
  const character = chars.find(c => c.id === pick.char) ?? chars[0];
  if (triedAndFailed(creature, key, character)) return ui.notifications.warn(loc("AlreadyTried", { name: character.name, part: entry.name }));
  // in combat: the free check of this turn, or an action (which Darshyne's suite must still have to give)
  const cost = studyCost(character), key0 = turnKey(character);
  if (cost === "action" && das()) {
    const issues = das().issues(character, "action");
    if (issues.length) return ui.notifications.warn(loc(issues.includes("notYourTurn") ? "CostNotYourTurn" : "CostNoAction", { name: character.name }));
  }
  const skillKey = skillFor(pick.skill, creature, character);
  const result = await sys.roll(character, skillKey);
  if (!result) return;
  if (cost === "free" && key0) await character.setFlag(MOD, "freeStudy", key0);
  else if (cost === "action") await spendAction(character);
  const success = result.total >= dc;
  // DC20's Analyze Creature: each 5 over the DC teaches one more statistic (the hidden ones first, at random)
  const extra = [];
  if (success && game.settings.get(MOD, "extraPer5") && sys.extraPer5) {
    let n = Math.floor((result.total - dc) / 5);
    const hidden = sys.entries(creature).filter(e => e.key !== key && !isKnown(creature, e.key));
    const pool = [...hidden.filter(e => e.group === "stats"), ...hidden.filter(e => e.group !== "stats")];
    for (const e of pool.filter(e => e.group === "stats").sort(() => Math.random() - 0.5).concat(pool.filter(e => e.group !== "stats").sort(() => Math.random() - 0.5))) { if (n-- <= 0) break; extra.push(e); }
  }
  await requestChange(creature, success ? { reveal: [key, ...extra.map(e => e.key)] } : { failed: { key, characterId: character.id } });
  // the chat card everyone sees (the DC only if the GM lets the players see it)
  const skill = sys.skills(character)[skillKey] ?? skills[skillKey] ?? skillKey;
  const how = showDC ? loc("CheckVs", { skill, total: result.total, dc }) : loc("CheckOnly", { skill, total: result.total });
  const learned = [entry, ...extra].map(e => `<b>${esc(e.name)}</b>`).join(", ");
  const texts = success ? await learnedHtml([entry, ...extra]) : "";
  const msg = success ? loc("ChatSuccess", { name: esc(character.name), creature: esc(token.name), parts: learned }) : loc("ChatFail", { name: esc(character.name), creature: esc(token.name), part: `<b>${esc(entry.name)}</b>` });
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: character }), content: `<div class="cl-chat ${success ? "success" : "fail"}"><i class="fa-solid ${success ? "fa-book-open" : "fa-book"}"></i> ${msg}<div class="cl-how">${esc(how)}</div>${texts}</div>` });
}

// ---------------------------------------------------------------- the lore window

class LoreWindow extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    classes: ["creature-lore"], window: { icon: "fa-solid fa-book-open", resizable: true }, position: { width: 460, height: 600 },
    actions: { study: LoreWindow.#study, toggle: LoreWindow.#toggle, open: LoreWindow.#open, revealAll: LoreWindow.#revealAll, hideAll: LoreWindow.#hideAll, clearFailed: LoreWindow.#clearFailed }
  };

  /** One window per creature (per token). */
  static show(token) {
    const doc = token?.document ?? token;
    if (!doc?.actor) return;
    const id = `creature-lore-${doc.id}`;
    const open = foundry.applications.instances.get(id);
    if (open) return open.render({ force: true }).then(() => open.bringToFront());
    return new LoreWindow({ id, token: doc }).render({ force: true });
  }

  #expanded = new Set(); // parts the viewer has opened

  get token() { return this.options.token; }
  get creature() { return this.token.actor; }
  get title() { return loc("WindowTitle", { name: this.token.name }); }

  async _renderHTML() {
    const actor = this.creature, sys = S(), gm = game.user.isGM;
    if (!actor) return `<p>${esc(loc("Gone"))}</p>`;
    const entries = sys.entries(actor), groups = sys.groups(), known = lore(actor).revealed ?? {};
    const nKnown = entries.filter(e => known[e.key]).length;
    const char = myCharacters()[0];
    const head = `<header class="cl-head">
        <img src="${esc(this.token.texture?.src || actor.img)}" alt="">
        <div><h2>${esc(this.token.name)}</h2><div class="cl-count">${esc(loc("Known", { n: nKnown, of: entries.length }))}</div></div>
      </header>`;
    const gmBar = gm ? `<div class="cl-gm">
        <label>${esc(loc("DC"))} <input type="number" name="dc" min="1" value="${esc(lore(actor).dc ?? "")}" placeholder="${esc(creatureDC(actor))}" data-tooltip="${esc(loc("DCTip"))}"></label>
        <button type="button" data-action="revealAll"><i class="fa-solid fa-eye"></i> ${esc(loc("RevealAll"))}</button>
        <button type="button" data-action="hideAll"><i class="fa-solid fa-eye-slash"></i> ${esc(loc("HideAll"))}</button>
        <button type="button" data-action="clearFailed" data-tooltip="${esc(loc("ClearFailedTip"))}"><i class="fa-solid fa-rotate-left"></i></button>
      </div>` : "";
    let body = "";
    for (const [g, label] of Object.entries(groups)) {
      const rows = entries.filter(e => e.group === g);
      if (!rows.length) continue;
      const items = [];
      for (const e of rows) {
        const isKnownNow = !!known[e.key], seen = gm || isKnownNow, failed = !gm && !isKnownNow && triedAndFailed(actor, e.key, char);
        const pic = e.img ? `<img src="${esc(e.img)}" alt="">` : `<i class="${esc(e.icon ?? "fa-solid fa-circle-question")}"></i>`;
        const opened = seen && (this.#expanded.has(e.key) || (!e.img && isKnownNow));
        const by = isKnownNow && known[e.key].by ? game.users.get(known[e.key].by)?.name : "";
        const right = gm
          ? `<a class="cl-eye" data-action="toggle" data-key="${esc(e.key)}" data-tooltip="${esc(loc(isKnownNow ? "HideOne" : "RevealOne"))}"><i class="fa-solid ${isKnownNow ? "fa-eye" : "fa-eye-slash"}"></i></a>`
          : isKnownNow ? "" : failed ? `<span class="cl-failed" data-tooltip="${esc(loc("FailedTip"))}"><i class="fa-solid fa-ban"></i></span>`
          : `<button type="button" class="cl-study" data-action="study" data-key="${esc(e.key)}"><i class="fa-solid fa-dice-d20"></i> ${esc(loc("Study"))}</button>`;
        items.push(`<li class="cl-entry ${isKnownNow ? "known" : "secret"}${opened ? " opened" : ""}" data-key="${esc(e.key)}">
          <div class="cl-row" ${seen ? `data-action="open" data-key="${esc(e.key)}"` : ""}>
            <span class="cl-pic">${pic}${isKnownNow ? "" : `<span class="cl-q">?</span>`}</span>
            <span class="cl-name">${esc(e.name)}${by && gm ? `<small>${esc(loc("LearnedBy", { name: by }))}</small>` : ""}${!gm && !isKnownNow ? `<small><i class="fa-solid fa-dice-d20"></i> ${esc(checkLabel(checkOf(actor, e), actor))}</small>` : ""}</span>
            ${gm ? `<select class="cl-check" data-key="${esc(e.key)}" data-tooltip="${esc(loc("CheckTip"))}">${checkOptions(lore(actor).checks?.[e.key] ?? "", { blank: loc("CheckDefault", { check: checkLabel(game.settings.get(MOD, "checks")?.[kindOf(e)] || sys.checks?.[kindOf(e)] || "type", actor) }) })}</select>` : ""}
            ${right}
          </div>
          ${opened ? `<div class="cl-text">${await e.html()}</div>` : !seen ? `<div class="cl-unknown">${esc(loc("Unknown"))}</div>` : ""}
        </li>`);
      }
      body += `<section class="cl-group"><h3>${esc(label)}</h3><ul>${items.join("")}</ul></section>`;
    }
    return `${head}${gmBar}<div class="cl-body">${body || `<p>${esc(loc("NothingToLearn"))}</p>`}</div>`;
  }

  _replaceHTML(result, content) {
    content.innerHTML = result;
    content.querySelector('.cl-gm input[name="dc"]')?.addEventListener("change", ev => requestChange(this.creature, { dc: ev.target.value }));
    for (const sel of content.querySelectorAll("select.cl-check")) {
      sel.addEventListener("click", ev => ev.stopPropagation());
      sel.addEventListener("change", ev => requestChange(this.creature, { check: { key: sel.dataset.key, value: ev.target.value } }));
    }
  }

  static #study(event, target) { study(this.token, target.dataset.key); }
  static async #toggle(event, target) {
    const k = target.dataset.key, hide = isKnown(this.creature, k);
    await requestChange(this.creature, hide ? { hide: [k] } : { reveal: [k] });
    if (!hide) announceReveal(this.token, [k]);
  }
  static #open(event, target) { if (event.target.closest("button, a, select")) return; const k = target.dataset.key; if (this.#expanded.has(k)) this.#expanded.delete(k); else this.#expanded.add(k); this.render(); }
  static async #revealAll() {
    const hidden = S().entries(this.creature).filter(e => !isKnown(this.creature, e.key)).map(e => e.key);
    await requestChange(this.creature, { all: "reveal" });
    if (hidden.length) announceReveal(this.token, hidden);
  }
  static #hideAll() { requestChange(this.creature, { all: "hide" }); }
  static #clearFailed() { requestChange(this.creature, { clearFailed: true }); ui.notifications.info(loc("FailedCleared")); }
}

/** The GM's window for the check each kind of part asks for (Configure Settings → Creature Lore). */
class ChecksConfig extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "creature-lore-checks", tag: "form", classes: ["creature-lore-checks"], position: { width: 440 },
    window: { title: "CREATURELORE.ChecksTitle", icon: "fa-solid fa-dice-d20" },
    form: { closeOnSubmit: true, handler: ChecksConfig.#save },
    actions: { reset: ChecksConfig.#reset }
  };
  async _renderHTML() {
    const sys = S(), own = game.settings.get(MOD, "checks") ?? {};
    const rows = Object.entries(sys.kinds()).map(([kind, label]) =>
      `<div class="form-group"><label>${esc(label)}</label><select name="${esc(kind)}">${checkOptions(own[kind] || sys.checks?.[kind] || "type")}</select></div>`).join("");
    return `<p class="hint">${esc(loc("ChecksIntro"))}</p>${rows}
      <footer class="form-footer"><button type="button" data-action="reset"><i class="fa-solid fa-rotate-left"></i> ${esc(loc("ChecksReset"))}</button>
      <button type="submit"><i class="fa-solid fa-floppy-disk"></i> ${esc(loc("Save"))}</button></footer>`;
  }
  _replaceHTML(result, content) { content.innerHTML = result; }
  static async #save(event, form, formData) {
    const sys = S(), out = {};
    for (const [k, v] of Object.entries(formData.object)) if (v && v !== (sys.checks?.[k] || "type")) out[k] = v;
    await game.settings.set(MOD, "checks", out);
  }
  static async #reset() { await game.settings.set(MOD, "checks", {}); this.render(); }
}

/** Every open lore window showing this creature. */
function windowsFor(actor) {
  const base = baseActor(actor);
  return [...foundry.applications.instances.values()].filter(a => a instanceof LoreWindow && baseActor(a.creature) === base);
}

/** The token a player means: the one they target, else the one they have selected, else the active combatant. */
function tokenInFocus() {
  return [...game.user.targets][0] ?? canvas.tokens?.controlled?.find(t => !t.actor?.isOwner || game.user.isGM) ?? game.combat?.combatant?.token?.object ?? null;
}

// ---------------------------------------------------------------- chat cards

/** The creature and feature a chat card is about (a feature used or sent to chat), or null. */
function cardFeature(message) {
  const actor = ChatMessage.getSpeakerActor(message.speaker);
  if (!actor) return null;
  let item = null;
  const dc20Id = message.flags?.dc20rpg?.itemId;
  if (dc20Id) item = actor.items.get(dc20Id);
  else item = message.getAssociatedItem?.() ?? null; // (D&D 5e)
  if (!item || item.parent?.id !== actor.id) return null;
  return { actor, item };
}

/**
 * A player looking at the card of a creature's feature they haven't learned: the name and picture stay,
 * the text is replaced by "not yet known". The GM, and the creature's owners, see the card as it is.
 */
function hideCardText(message, html) {
  if (game.user.isGM || !game.settings.get(MOD, "hideChat")) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  const found = root && cardFeature(message);
  if (!found || !S().isCreature(found.actor) || found.actor.isOwner) return;
  if (isKnown(found.actor, `item-${found.item.id}`)) return;
  const note = `<p class="cl-chat-hidden"><i class="fa-solid fa-book"></i> ${esc(loc("ChatHidden"))}</p>`;
  // DC20: .description; D&D 5e 5.x and later: .card-description (folded under the header); older 5e cards: .card-content.
  const parts = root.querySelectorAll(".chat_v2 .description, .chat-card .card-description, .chat-card .card-content, .item-card .card-content");
  parts.forEach((el, i) => {
    el.classList.remove("collapsible", "collapsed"); // (so the note shows without opening the card)
    el.innerHTML = i === 0 ? note : "";
  });
}

/** A part was learned or hidden: the chat cards of that creature's features show it (or stop showing it). */
function refreshCards(actor) {
  const base = baseActor(actor);
  for (const m of game.messages.contents.slice(-200)) {
    const f = cardFeature(m);
    if (f && baseActor(f.actor) === base) ui.chat?.updateMessage?.(m);
  }
}

// ---------------------------------------------------------------- hooks

Hooks.once("init", () => {
  const reg = (key, data) => game.settings.register(MOD, key, { scope: "world", config: true, ...data });
  reg("dcFormula", { name: "CREATURELORE.DCFormulaName", hint: "CREATURELORE.DCFormulaHint", type: String, default: "" });
  reg("showDC", { name: "CREATURELORE.ShowDCName", hint: "CREATURELORE.ShowDCHint", type: Boolean, default: false });
  reg("retry", { name: "CREATURELORE.RetryName", hint: "CREATURELORE.RetryHint", type: String, default: "again",
    choices: { again: "CREATURELORE.RetryAgain", combat: "CREATURELORE.RetryCombat", never: "CREATURELORE.RetryNever" } });
  reg("extraPer5", { name: "CREATURELORE.ExtraName", hint: "CREATURELORE.ExtraHint", type: Boolean, default: true });
  reg("hideChat", { name: "CREATURELORE.HideChatName", hint: "CREATURELORE.HideChatHint", type: Boolean, default: true, onChange: () => ui.chat?.render() });
  reg("chatText", { name: "CREATURELORE.ChatTextName", hint: "CREATURELORE.ChatTextHint", type: Boolean, default: true });
  reg("playerChoice", { name: "CREATURELORE.PlayerChoiceName", hint: "CREATURELORE.PlayerChoiceHint", type: Boolean, default: false });
  reg("checks", { config: false, type: Object, default: {}, onChange: () => rerenderAll() });
  game.settings.registerMenu(MOD, "checksMenu", { name: "CREATURELORE.ChecksTitle", label: "CREATURELORE.ChecksButton", hint: "CREATURELORE.ChecksHint",
    icon: "fa-solid fa-dice-d20", type: ChecksConfig, restricted: true });
  reg("tooltips", { name: "CREATURELORE.TooltipsName", hint: "CREATURELORE.TooltipsHint", type: Boolean, default: true, requiresReload: true });
  reg("tooltipsSetUp", { config: false, type: Boolean, default: false });
  reg("studyCost", { name: "CREATURELORE.CostName", hint: "CREATURELORE.CostHint", type: String, default: "freeThenAction",
    choices: { free: "CREATURELORE.CostChoiceFree", freeThenAction: "CREATURELORE.CostChoiceFirst", action: "CREATURELORE.CostChoiceAction" } });
  reg("actionNote", { name: "CREATURELORE.ActionNoteName", hint: "CREATURELORE.ActionNoteHint", type: Boolean, default: true });
  game.keybindings.register(MOD, "open", { name: "CREATURELORE.KeyName", hint: "CREATURELORE.KeyHint", editable: [{ key: "KeyL" }],
    onDown: () => { const t = tokenInFocus(); if (t) LoreWindow.show(t); else ui.notifications.info(loc("TargetFirst")); return true; } });
});

/** Every open lore window draws itself again (a setting changed). */
function rerenderAll() { for (const a of foundry.applications.instances.values()) if (a instanceof LoreWindow) a.render(); }

/** Can this user open the creature's sheet? Players without that see its lore instead. */
const seesSheet = actor => game.user.isGM || actor?.testUserPermission(game.user, "LIMITED");
/** Is this a creature a player would study (not their own)? */
const studied = actor => !!actor && S().isCreature(actor) && (game.user.isGM || !actor.isOwner);

/**
 * A player double-clicks a creature whose sheet they may not open: its lore window opens instead.
 * (Foundry lets a double-click through only to those who can see the sheet; for the others it now opens the lore.)
 */
function patchDoubleClick() {
  const proto = CONFIG.Token.objectClass?.prototype;
  if (!proto || proto._creatureLorePatched) return;
  const canView = proto._canView, onClickLeft2 = proto._onClickLeft2;
  proto._canView = function (user, event) {
    if (canView.call(this, user, event)) return true;
    // (only the double-click asks with an event; Foundry's own blocks first: another layer, a drag, the ruler)
    if (!event || user !== game.user || !studied(this.actor) || !this.layer.active || this.layer._draggedToken) return false;
    if (canvas.regions?._placementContext || canvas.controls?.ruler?.active) return false;
    if (CONFIG.Canvas.rulerClass?.canMeasure && event.type === "pointerdown") return false;
    return true;
  };
  proto._onClickLeft2 = function (event) {
    if (!seesSheet(this.actor) && studied(this.actor)) { event?.stopPropagation?.(); return LoreWindow.show(this); }
    return onClickLeft2.call(this, event);
  };
  proto._creatureLorePatched = true;
}

/** The token a sheet is about (its own, or one on the scene, or the actor as it would be placed). */
function sheetToken(app) {
  const actor = app.actor ?? app.document;
  return app.token ?? actor?.token ?? actor?.getActiveTokens?.(true, true)?.[0]
    ?? { id: `actor-${actor.id}`, name: actor.prototypeToken?.name || actor.name, actor, texture: { src: actor.prototypeToken?.texture?.src || actor.img } };
}

Hooks.once("setup", () => {
  patchDoubleClick();
  if (game.settings.get(MOD, "tooltips")) setupTooltips({ isKnown, studied, loc });
});

// a creature's sheet (for those who may see it): a header button to its lore
Hooks.on("getHeaderControlsActorSheetV2", (app, controls) => {
  const actor = app.actor ?? app.document;
  if (!studied(actor)) return;
  controls.unshift({ icon: "fa-solid fa-book-open", label: "CREATURELORE.OpenLore", action: "creatureLore", onClick: () => LoreWindow.show(sheetToken(app)) });
});

// Darshyne's Automation Suite: "Creature lore" in the right-click menu of a creature's token
Hooks.on("dnd5e-combat.tokenMenu", (entries, { target }) => {
  const doc = target?.document ?? target;
  if (!studied(doc?.actor)) return;
  entries.push({ icon: "fa-solid fa-book-open", label: loc("OpenLore"), run: () => LoreWindow.show(doc) });
});

Hooks.once("ready", () => {
  game.socket.on(SOCKET, data => {
    if (game.users.activeGM !== game.user) return;
    if (data?.type === "spend") return fromUuid(data.uuid).then(a => a && das()?.spend(a, "action"));
    if (data?.type !== "change") return;
    applyChange(data.uuid, data.change, data.user);
  });
  game.modules.get(MOD).api = { show: LoreWindow.show, study, creatureDC, isKnown, reveal: (actor, keys) => requestChange(actor, { reveal: keys }), hide: (actor, keys) => requestChange(actor, { hide: keys }) };
});

// what is known changed: every window showing that creature, and the tracker, show the new state
Hooks.on("updateActor", (actor, changes) => {
  if (!changes.flags?.[MOD]) return;
  for (const w of windowsFor(actor)) w.render();
  if (!game.user.isGM) refreshCards(actor);
});

Hooks.on("renderChatMessageHTML", hideCardText);
// D&D 5e 5.x and later draws a feature's card after the hook above: hide its text once it is drawn.
Hooks.on("dnd5e.renderChatMessage", hideCardText);

// the book by each creature on the combat tracker
Hooks.on("renderCombatTracker", (app, html) => {
  const root = html instanceof HTMLElement ? html : html?.[0], combat = app.viewed ?? game.combat;
  if (!root || !combat) return;
  for (const li of root.querySelectorAll("[data-combatant-id]")) {
    const c = combat.combatants.get(li.dataset.combatantId);
    if (!c?.actor || !c.token || (c.hidden && !game.user.isGM)) continue;
    if (!S().isCreature(c.actor) || (c.actor.isOwner && !game.user.isGM)) continue;
    const controls = li.querySelector(".combatant-controls");
    if (!controls || controls.querySelector(".cl-book")) continue;
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "inline-control combatant-control icon fa-solid fa-book-open cl-book";
    btn.dataset.tooltip = loc("OpenLore"); btn.setAttribute("aria-label", loc("OpenLore"));
    btn.addEventListener("click", ev => { ev.stopPropagation(); LoreWindow.show(c.token); });
    controls.append(btn);
  }
});

// the GM's token HUD: a book to open the creature's lore
Hooks.on("renderTokenHUD", (hud, html) => {
  if (!game.user.isGM) return;
  const root = html instanceof HTMLElement ? html : html?.[0], token = hud.object;
  if (!root || !S().isCreature(token?.actor)) return;
  const col = root.querySelector(".col.right");
  if (!col || col.querySelector(".cl-hud")) return;
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "control-icon cl-hud"; btn.dataset.tooltip = loc("OpenLore");
  btn.innerHTML = `<i class="fa-solid fa-book-open"></i>`;
  btn.addEventListener("click", () => LoreWindow.show(token));
  col.append(btn);
});
