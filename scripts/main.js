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
 * Players open the window from the combat tracker (the book by an enemy's name) or with a key (L) for the token they target.
 */
import { SYSTEM } from "./systems.js";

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

/**
 * Change what is known about a creature (the GM's client does it; players ask through the socket).
 * change: { reveal: [keys], hide: [keys], failed: { key, characterId }, dc, clearFailed, all: "reveal"|"hide" }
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

/** A player studies one hidden part of a creature: pick the character and the check, roll it, and tell the table. */
async function study(token, key) {
  const creature = token.actor, sys = S();
  const entry = sys.entries(creature).find(e => e.key === key);
  if (!entry || isKnown(creature, key)) return;
  const chars = myCharacters();
  if (!chars.length) return ui.notifications.warn(loc("NoCharacter"));
  const skills = sys.skills(chars[0]), def = sys.defaultSkill(creature), dc = creatureDC(creature), showDC = game.settings.get(MOD, "showDC");
  const content = `
    <p>${esc(loc("StudyIntro", { part: entry.name, creature: token.name }))}</p>
    ${chars.length > 1 ? `<div class="form-group"><label>${esc(loc("Character"))}</label><select name="char">${chars.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></div>` : ""}
    <div class="form-group"><label>${esc(loc("Check"))}</label><select name="skill">${Object.entries(skills).map(([k, v]) => `<option value="${k}" ${k === def ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></div>
    ${showDC || game.user.isGM ? `<p class="hint">${esc(loc("DCIs", { dc }))}</p>` : ""}
    ${game.settings.get(MOD, "actionNote") ? `<p class="hint">${esc(loc(sys.id === "dc20rpg" ? "ActionNoteDC20" : "ActionNote"))}</p>` : ""}`;
  const pick = await foundry.applications.api.DialogV2.wait({
    window: { title: loc("StudyTitle", { creature: token.name }), icon: "fa-solid fa-book-open" }, classes: ["creature-lore-dialog"], content, rejectClose: false,
    buttons: [{ action: "roll", label: loc("Roll"), icon: "fa-solid fa-dice-d20", default: true, callback: (e, b) => ({ char: b.form.elements.char?.value, skill: b.form.elements.skill.value }) },
      { action: "cancel", label: loc("Cancel"), icon: "fa-solid fa-xmark", callback: () => null }]
  });
  if (!pick) return;
  const character = chars.find(c => c.id === pick.char) ?? chars[0];
  if (triedAndFailed(creature, key, character)) return ui.notifications.warn(loc("AlreadyTried", { name: character.name, part: entry.name }));
  const result = await sys.roll(character, pick.skill);
  if (!result) return;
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
  const skill = skills[pick.skill] ?? pick.skill;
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
            <span class="cl-name">${esc(e.name)}${by && gm ? `<small>${esc(loc("LearnedBy", { name: by }))}</small>` : ""}</span>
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
  }

  static #study(event, target) { study(this.token, target.dataset.key); }
  static async #toggle(event, target) {
    const k = target.dataset.key, hide = isKnown(this.creature, k);
    await requestChange(this.creature, hide ? { hide: [k] } : { reveal: [k] });
    if (!hide) announceReveal(this.token, [k]);
  }
  static #open(event, target) { if (event.target.closest("button, a")) return; const k = target.dataset.key; if (this.#expanded.has(k)) this.#expanded.delete(k); else this.#expanded.add(k); this.render(); }
  static async #revealAll() {
    const hidden = S().entries(this.creature).filter(e => !isKnown(this.creature, e.key)).map(e => e.key);
    await requestChange(this.creature, { all: "reveal" });
    if (hidden.length) announceReveal(this.token, hidden);
  }
  static #hideAll() { requestChange(this.creature, { all: "hide" }); }
  static #clearFailed() { requestChange(this.creature, { clearFailed: true }); ui.notifications.info(loc("FailedCleared")); }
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
  reg("retry", { name: "CREATURELORE.RetryName", hint: "CREATURELORE.RetryHint", type: String, default: "combat",
    choices: { again: "CREATURELORE.RetryAgain", combat: "CREATURELORE.RetryCombat", never: "CREATURELORE.RetryNever" } });
  reg("extraPer5", { name: "CREATURELORE.ExtraName", hint: "CREATURELORE.ExtraHint", type: Boolean, default: true });
  reg("hideChat", { name: "CREATURELORE.HideChatName", hint: "CREATURELORE.HideChatHint", type: Boolean, default: true, onChange: () => ui.chat?.render() });
  reg("chatText", { name: "CREATURELORE.ChatTextName", hint: "CREATURELORE.ChatTextHint", type: Boolean, default: true });
  reg("actionNote", { name: "CREATURELORE.ActionNoteName", hint: "CREATURELORE.ActionNoteHint", type: Boolean, default: true });
  game.keybindings.register(MOD, "open", { name: "CREATURELORE.KeyName", hint: "CREATURELORE.KeyHint", editable: [{ key: "KeyL" }],
    onDown: () => { const t = tokenInFocus(); if (t) LoreWindow.show(t); else ui.notifications.info(loc("TargetFirst")); return true; } });
});

Hooks.once("ready", () => {
  game.socket.on(SOCKET, data => {
    if (data?.type !== "change" || game.users.activeGM !== game.user) return;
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
