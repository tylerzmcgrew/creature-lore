/**
 * Sephral's Token Tooltips: what a player sees when hovering a creature follows what the party has learned.
 *
 * - Each value of the tooltip that a part of the lore covers (hit points, armor class, speed, senses...) shows for a
 *   creature only once that part is learned. The GM, and the creature's owners, see the tooltip as it is.
 * - Until its hit points are learned, a creature shows them described ("Bloodied"), through a field this module adds.
 * - Once, the GM's tooltips are set to show the values the lore covers to everyone (the lore now decides who sees them).
 *
 * The tooltip module has no hook for this, so its field list (presets.mjs) is changed in place: the same file, loaded
 * from the same address, is the same module the tooltips use. If that module changes, this does nothing.
 */
const TT = "sephrals-token-tooltips";
const MOD = "creature-lore";

/** The part of the lore each tooltip value belongs to (by field id). */
const COVERS = {
  dnd5e: { hp: "stat-hp", tempHp: "stat-hp", ac: "stat-ac", speed: "stat-speed", senses: "stat-senses", passive: "stat-senses",
    passiveInsight: "stat-abil", passiveInvestigation: "stat-abil", spellDc: "stat-spells" },
  // DC20 and other systems: the token bars, when a bar shows health
  generic: { bar1: "bar", bar2: "bar" }
};
/** The values the one-time setup opens to everyone (the lore hides them until learned). */
const OPEN = ["hp", "ac", "speed", "bar1"];
/** The token bar that shows health (DC20: resources.health). */
const healthBar = (token, bar) => /(^|\.)(hp|health)$/i.test(token?.getBarAttribute?.(bar)?.attribute ?? "");

/** Hit points as the tooltips read them. */
function hitPoints(actor) {
  const hp = actor?.system?.attributes?.hp ?? actor?.system?.resources?.health;
  return hp && typeof hp === "object" ? { value: hp.value, max: hp.effectiveMax ?? hp.max } : null;
}

export function setupTooltips({ isKnown, studied, loc }) {
  const module = game.modules.get(TT);
  if (!module?.active) return;
  // hidden: a player looking at a creature, and the party hasn't learned this part
  const hidden = (actor, key) => !game.user.isGM && studied(actor) && !isKnown(actor, key);
  const patched = patchFields(hidden);

  // until the hit points are learned: described (Bloodied...) instead of the numbers
  Hooks.once("ready", async () => {
    const api = module.api, presetId = await patched;
    if (!presetId) return;
    try {
      api?.registerField?.({ id: "creatureLoreHealth", type: "resource", label: loc("TooltipHealth"), icon: "fa-solid fa-heart-pulse",
        read: actor => (hidden(actor, "stat-hp") ? hitPoints(actor) : null),
        defaults: { enabled: true, audience: "everyone", display: "bar",
          forms: { party: "descriptive", friendly: "descriptive", neutral: "descriptive", hostile: "descriptive", secret: "hidden" } } });
    } catch (err) { console.warn(`${MOD} | Token Tooltips: could not add the health field`, err); }
    if (game.user.isGM && !game.settings.get(MOD, "tooltipsSetUp")) await openValues(api, presetId, loc);
    api?.refresh?.();
  });
  // learning something shows it at once
  Hooks.on("updateActor", (actor, changes) => { if (changes.flags?.[MOD]) module.api?.refresh?.(); });
}

/** Each tooltip value the lore covers reads nothing while its part is hidden. Returns the preset's id, or null. */
async function patchFields(hidden) {
  let presets;
  try { presets = await import(foundry.utils.getRoute(`modules/${TT}/scripts/presets.mjs`)); }
  catch (err) { console.warn(`${MOD} | Token Tooltips: could not read its fields`, err); return null; }
  const preset = presets.presetFor?.(game.system.id);
  if (!preset?.fields) return null;
  const covers = COVERS[preset.id] ?? {};
  for (const field of preset.fields) {
    const key = covers[field.id];
    if (!key || field._creatureLore) continue;
    const read = field.read ?? (({ actor }) => presets.getPath(actor, field.path));
    field.read = args => {
      const part = key === "bar" ? (healthBar(args.token, field.id) ? "stat-hp" : null) : key;
      if (part && hidden(args.actor, part)) return null;
      return read(args);
    };
    field._creatureLore = true;
  }
  return preset.id;
}

/** Once: the values the lore covers are shown exactly to everyone (until learned, the lore hides them from players). */
async function openValues(api, presetId, loc) {
  try {
    const { toStored } = await import(foundry.utils.getRoute(`modules/${TT}/scripts/fields.mjs`));
    const fields = api.fields();
    for (const f of fields) {
      if (!OPEN.includes(f.id)) continue;
      f.config.audience = "everyone";
      f.config.forms.neutral = f.config.forms.hostile = "exact";
    }
    const stored = foundry.utils.deepClone(game.settings.get(TT, "fieldConfig") ?? {});
    stored[presetId] = toStored(fields);
    await game.settings.set(TT, "fieldConfig", stored);
    await game.settings.set(MOD, "tooltipsSetUp", true);
    ui.notifications.info(loc("TooltipsSetUp"));
  } catch (err) { console.warn(`${MOD} | Token Tooltips: could not set up the fields`, err); }
}
