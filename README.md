# Creature Lore

**Version 0.3.0** · Foundry VTT V14 · DC20 and D&D 5e

Players learn about the creatures they fight one piece at a time. Every part of a creature's stat block is listed by name (its attacks, abilities, defenses, health, speed...), but what each part says stays hidden until a player makes a knowledge check to learn it. Once learned, it is known to the whole table and nobody has to roll for it again.

## Installation

In Foundry, go to **Add-on Modules → Install Module** and paste this into **Manifest URL**:

```
https://github.com/tylerzmcgrew/creature-lore/releases/latest/download/module.json
```

Or download `creature-lore.zip` from the [latest release](https://github.com/tylerzmcgrew/creature-lore/releases/latest) and unzip it into a folder named `creature-lore` inside your Foundry `Data/modules/` folder (the folder name must match, or Foundry will not update it).

Enable **Creature Lore** in your world.

## What it does

- **Open a creature's lore** by double-clicking its token, with the book button next to it on the combat tracker, or press **L** with a creature targeted. (Players who may open the creature's sheet find a book button in the sheet's header instead; the GM also has a book on the token HUD. With Darshyne's Automation Suite, the token's right-click menu has **Creature lore** too.)
- **Names are always shown.** Players see the name of every attack and ability, and every statistic (Defenses, Health, Movement, Resistances...), with a question mark until it is known.
- **Study one part.** A player clicks **Study** on a hidden part and rolls the check that part asks for, with the game system's own roll window. Each hidden part shows its check under its name.
- **Each kind of part has its own check.** By default in D&D 5e: Hit Points use Medicine; actions, bonus actions and reactions use History; spells use Arcana; everything else uses the knowledge that suits the creature's type (Nature for a beast, Religion for undead...). In DC20: Health uses Medicine, attacks History, spells Arcana, the rest the creature type's knowledge. A check can also be **Highest knowledge check**: the character rolls their best knowledge skill (5e: Arcana, History, Investigation, Nature or Religion; DC20: Arcana, History, Nature, Occultism or Religion). The GM sets these in **Configure Settings → Creature Lore → Set the checks**, and can change the check of one part of one creature in its lore window.
- **A success reveals it for everyone**, with a chat card saying who learned what and showing what it does. It stays known for every token of that creature, in every later fight.
- **Chat cards keep the secret.** When a creature uses a feature (or the GM sends it to chat), players see its name and picture, but not its text, until they have learned it. Once learned, the text appears, on old cards too.
- **DC20's Analyze Creature:** each 5 the check beats the DC by also reveals one more hidden part, statistics first (a setting).
- **After a failure** a character may try again (a setting can make them wait for the next combat, or never try that part again; the GM can clear failed attempts).
- **In combat, one free check on your turn.** Each character gets one free check on their own turn; each further check costs 1 action (1 AP in DC20). The study window says which it is. With Darshyne's Automation Suite (D&D 5e) the action is spent for you, and a check is refused when no action is left or it isn't that character's turn. Outside combat, studying is free. (A setting can make every check free, or every check cost an action.)
- **The GM sees everything** in the same window: an eye on each part shows or hides it, a list picks its check, there are Reveal all / Hide all buttons, and the creature's DC can be set by hand.
- **Token tooltips follow the lore.** With [Sephral's Token Tooltips](https://github.com/Sephral/sephrals-token-tooltips), a player hovering a creature sees its armor class, speed, senses and hit points only once the party has learned them. Until its hit points are learned they are only described ("Unhurt", "Bloodied"...). The first time the GM loads the world, the tooltips are set to show hit points, armor class and speed to everyone, since the lore now decides who sees them; the GM can change that in the tooltips' own settings.

The DC is 10 in DC20 (as in Analyze Creature) and 10 + CR in D&D 5e, unless you change the formula or set a creature's DC yourself. Players don't see the DC unless you allow it.

## Settings

| Setting | Description | Default |
| --- | --- | --- |
| DC formula | How hard a creature is to study, using its data (for example `10 + @details.cr`). Empty uses the system default. | Empty |
| Players see the DC | Show the DC in the study window and on the chat card. | Off |
| After a failed check | May try again, next combat, or never. | May try again |
| Studying in combat | Always free; one free check on your turn, then 1 action each; or 1 action each. | One free, then 1 action |
| Each 5 over the DC teaches more (DC20) | As in Analyze Creature. | On |
| Show what was learned in chat | The chat card for a successful study, or a part the GM reveals, shows what that part does. | On |
| Hide unlearned features in chat | Players see only the name and picture of a feature's chat card until they learn it. | On |
| Set the checks | The check that learns each kind of part (a window). | See above |
| Players may pick another check | Off: a player makes the check the part asks for. On: it is suggested, but the player may pick any other. | Off |
| Token tooltips follow the lore | With Sephral's Token Tooltips: creature values in the tooltip show only once learned. | On |
| Show what a study costs | In combat, a line in the study window says whether the check is free or costs an action. | On |

## Translations

All the module's text is in [`lang/en.json`](lang/en.json). To translate it, copy that file (for example to `lang/de.json`), translate the text on the right of each line (keep the words in `{braces}` as they are), and open a pull request or an issue with the file.

## Support

Open an issue at <https://github.com/tylerzmcgrew/creature-lore/issues> with your Foundry version, game system and version, active modules and any console (F12) errors.

## Changelog

What changed in each version: [CHANGELOG.md](CHANGELOG.md).

## AI assistance

This module was written with AI assistance (Claude, by Anthropic). The author describes what it should do, tests it in Foundry and maintains it.

## License

MIT. See [LICENSE](LICENSE).
