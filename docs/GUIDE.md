# Spellwright guide

The whole of what Spellwright does, for the GM who wants the detail. The README has install and first use.

## What it does

**Prompts on cast.** When you cast a leveled spell, the console appears only if
all four of these hold:

1. It is a spell of level 1 or higher.
2. dnd5e would not have offered a slot choice on its own, or its slot dialog
   was switched off before it could.
3. You have an unspent slot above the spell's base level.
4. That higher slot would actually change the result.

The usual reason for (2) is a spell whose casting method is `innate` or
`atwill`, common on imported spells. dnd5e treats those as unscalable and
will not spend a slot for them, so the module supplies the scaling and spends
the slot itself.

The other reason is midi-qol's **auto consume resources** setting. Set to
"both" or "spells only", it turns dnd5e's slot dialog off and casts at the
base slot, and only brings the dialog back once that slot level runs out. To
the player, the upcast question then appears only some of the time. Spellwright
notices the skipped dialog and asks instead. Choosing "Cast at base" goes
straight through, as midi-qol intended. A cast whose slot or level was already
chosen by something else (this console, Token Action HUD, chris-premades) is
never second-guessed.

**One click to answer.** The question lists one row per higher slot, each
showing what it buys ("2d8 + 3", "+2 targets"), with the cheapest useful slot
highlighted. Click a row to cast at that level. Resting the pointer on a row
lights it, and the orrery over your token shows the same level. The keyboard
works too:

| Key | Casts |
|---|---|
| Enter | the highlighted slot (the one under the pointer, else the suggestion) |
| 1 to 9 | that slot level |
| B | at base, as dnd5e would |
| Esc | nothing: the cast is cancelled, no slot is spent, and a short notice says so (the first time, with the Shift tip below) |

**Skip the question once.** Hold Shift as you cast and the spell goes off at base
with no question, as dnd5e does with Shift.

**A key for the console.** Shift+U opens Spellwright for the selected token's
character, else your own. Change it under Configure Controls.

**Don't ask for this spell.** The question has a link to stop asking about one
spell, for the heal you cast every round. It goes off at base from then on. The
browse window marks that spell with **Ask again** to turn the question back on,
and the spell's right-click menu has **Ask again before casting** (or **Don't ask
before casting**).

**Upcast from the spell.** Right-click a leveled spell on the sheet and choose
**Upcast…** to open the question for that spell.

**Says what an upcast bought.** For a gain dnd5e does not roll, such as extra
targets or a longer duration, the line goes on dnd5e's own spell card.

The window opens where you last left it.

**One motion switch for the combat modules.** Marshal, Spellwright, Second Throw,
Crit & Fumble Tables and Ancestral Weapons share one client setting, "Motion and
sound (all combat modules)", shown under the first of them you have on. Left at
"Each module decides", Spellwright's own Motion setting is used.

**Browses by slot.** The button on the Spells tab opens the console on its own:
pick a slot level and see everything it can cast, each showing what it gains,
biggest gains first. Type in the search box to find a spell.
`macros/open-spellwright.js` does the same from the hotbar. The macro is not
declared in `module.json`, so its one notification string is plain English
rather than localized.

**Moves like ink, if you want it to.** The question unrolls when it opens,
the marker glides to the level you pick and its label inks in, a slot spent
while the console is open drains its pip, and a new Spellwright chat card
unrolls with a pen line under the spell's name. Set **Motion** to Off, or turn
on your system's reduce motion setting, and everything appears at once.

**An orrery while you choose.** While the question or the console is open
and your character has a token on the scene, a small orrery turns round it: one
tilted orbit for each level you point at or pick, a violet planet riding each,
the orbits passing behind the token and in front of it, and the level written
in gilt under the token. The slot pips in the window light up to match. Only
your screen shows that. When the spell goes off the orbits pull in, the planets
line up above the caster and fire a column of white-gold light, the orbits are
flung outward across the floor and motes drift down, at the level really cast.
Everyone who can see the token sees it; on their screens the orrery stands at
that level for a moment first. Close the question without casting and the
orrery fades away. The room dims at the peak, and the caster's rim and the light
on nearby tokens follow each token's own art. Turn it off per player with
**Light round your token when you upcast**; with Motion off (or if the orrery
cannot load) the plain rings of earlier versions appear and go without moving. A GM can replay it on any token without
casting:

```js
game.modules.get("spellwright").api.motion.demo("rings", token, { level: 5 });
```

Leave `token` out to use the selected token. Add `everyone: true` to send the
burst to the other screens as a real cast does.

**Explains itself, if you want it to.** Turn on "Explain why Spellwright asked"
for a short line naming why the question appeared. It is off by default.

### What browse mode hides

The slot rail answers "what does this slot buy me?", so it lists only entries
that actually gain something at the selected level. A spell cast at its own base
level gains nothing and is not shown; neither is one with no scaling to compute,
such as Misty Step.

One consequence worth knowing. The gain is computed from dnd5e's own scaling
data, so a spell the system has not configured scaling for is hidden even when
the rules say it upcasts. SRD Magic Missile is the clearest case: in dnd5e 5.x
its damage part carries no scaling and `getDamageConfig` returns the same
formula at every level, because the extra darts are left to the table rather
than automated. Those spells still upcast normally through dnd5e's own dialog;
this console simply will not claim a gain it cannot compute.

### Spells automated by chris-premades

chris-premades runs some of a spell's activities itself: Magic Missile's
per-dart bolt, or the swing of a summoned Spiritual Weapon. Those are never
listed in the console and never prompt, even while chris-premades has revealed
one on the sheet. The swing takes its damage from the level the spell was cast
at, which chris-premades pins on for you; spending a fresh slot on it would be
wrong. Attack with **Spiritual Weapon: Attack** on the caster's sheet, not with
a weapon added to the summoned token.

## Correcting spell data

Configure Settings has a GM button, **Correct spell scaling**. It lists, per
character, the 2014 spells whose data dnd5e gets wrong, and writes nothing until
you confirm. Old values are kept on each item, and the same window undoes them.

It corrects two things. Eight spells scale the wrong amount of damage or
healing (see `docs/UPCAST-COVERAGE.md`). The worst two are False Life and Aid:
as dnd5e ships them, casting either with a higher slot gives LESS than casting it
at its own level, and an upcast Aid lowers hit points. Fourteen spells that gain a target per slot, such as
Bless and Hold Person, store their target count as a bare number; the correction
rewrites it as the formula dnd5e's own 2024 spells use, so the count on the chat
card rises with the slot. Nothing in dnd5e enforces that count, so this changes
what the card says, not who you may target.

2024 spells are never touched.

One damaged item on a character never stops the run. An item whose own data
dnd5e rejects (a Cast activity linked to a feature instead of a spell, say)
makes Foundry throw every time that character is edited, even after the edit
was saved. Spellwright checks whether each correction was saved, carries on
with the rest, and afterwards names any it could not write. Undo does the
same.

## Settings

| Setting | Who | Default |
|---|---|---|
| Ask me about upcasting | each player | on |
| Explain why Spellwright asked | each player | off |
| Announce what an upcast gains | each player | on |
| Motion | each player | Full |
| Rings of light when you upcast | each player | on |
| Allow forcing items past their rating | GM | off |
| Epic Roll for forcing an item | GM | Arcana |
| Epic Roll DC | GM | 15 |

### Wands and staffs that pay with their own charges

Some items upcast by themselves. dnd5e 5.3's Wand of Fireballs casts at 3rd
and spends one more charge for each level above that, up to 9th. When the
console casts such an item at a higher level, it casts it the item's own way:
the wand spends its charges and no spell slot is spent. In browse mode the
item is listed with its cost ("Wand of Fireballs, 3 charges, no slot") and
only at levels it has the charges for. An item whose charges do not rise with
the level still spends the slot for the higher level, as before.

### Forcing items (optional)

Off by default. When a GM turns it on, a player may spend a slot to push a
wand, staff or scroll above the level its own activity allows. Doing so calls
for an Epic Roll; failing it means the spell still goes off, at half damage.

Forcing is chosen in the console, never at cast time: open it from the sheet,
pick the higher slot, and the item is listed with what that slot would add.
It works on any item whose activity casts a linked spell (a Cast activity),
which is how dnd5e builds wands and staffs. A spell scroll made by dnd5e's own
Create Scroll copies the spell onto the scroll instead of linking it, so such
a scroll cannot be forced.

This rule needs [Epic Rolls 5e](https://foundryvtt.com/packages/epic-rolls-5e).
Without it the setting has no effect and the console refuses to force, because
a missing roll is not a passed roll. Everything else works with it absent.
