# Spellwright: Upcast Console

dnd5e asks about upcasting only some of the time: some spells get a "Cast at level" choice, others go off at base
without a word. Spellwright asks exactly where dnd5e stays silent, shows what each higher slot buys ("2d8 + 3",
"+2 targets"), and spends the slot. **A spell dnd5e already asks about is never touched.**

For Foundry 13 and 14, dnd5e 5 and 6. Works with midi-qol and chris-premades.

## At the table

- **The question.** Cast a leveled spell while you hold a higher slot that would change the result, and a short list
  opens: one row per slot, the cheapest useful one lit. Click a row, or press Enter for the lit row, 1 to 9 for a level,
  B for base, Esc to cancel (no slot spent). Resting the pointer on a row lights it, and a small orrery round your token
  shows the same level: one orbit and planet per level. When the spell goes off, everyone who can see the token sees
  the planets line up and fire a column of light.
- **Skip it once:** hold Shift as you cast. **Stop asking for one spell:** the link under the question (turn it back on
  from the spell's right-click menu).
- **Browse by slot:** the Spellwright button on the Spells tab (or Shift+U) lists everything a slot can cast and what it
  gains.
- **What an upcast bought** (extra targets, a longer duration) goes on dnd5e's own spell card.
- **A willing ally.** Cast a spell whose text only gives a save to an unwilling creature (Enlarge/Reduce, Levitate,
  Polymorph) on an ally, and a window asks whether to skip the save. Yes: the spell takes effect. Needs midi-qol.
- With midi-qol's auto consume on, dnd5e's slot dialog is switched off; Spellwright asks instead, and "Cast at base"
  goes straight through.

The full detail (browse mode, chris-premades spells, wands that pay with charges, forcing items, motion) is in
[docs/GUIDE.md](docs/GUIDE.md).

## Settings

| Setting | Who | Default |
|---|---|---|
| Ask me about upcasting | each player | on |
| Explain why Spellwright asked | each player | off |
| Announce what an upcast gains | each player | on |
| Motion | each player | Full |
| Light round your token when you upcast | each player | on |
| Ask if a willing ally skips the save | GM | on |
| Allow forcing items past their rating | GM | off (needs Epic Rolls 5e) |
| Epic Roll for forcing an item / DC | GM | Arcana / 15 |

## Correcting spell data

A GM button under Configure Settings, **Correct spell scaling**, lists the 2014 spells whose data dnd5e gets wrong
(False Life and Aid give less when upcast; Bless and others never raise their target count) and writes nothing until you
confirm. Old values are kept on each item, and the same window undoes them. 2024 spells are never touched.

## Install

1. On Foundry's setup screen, open **Add-on Modules**, press **Install Module**, and paste this into **Manifest URL**:
   `https://github.com/angelispro/spellwright/releases/latest/download/module.json`
2. Launch your world, open **Manage Modules**, turn on Spellwright, and save.

## First use

1. As the GM, open Configure Settings, Spellwright, and press **Review
   corrections** under Correct spell scaling. It lists what it would change and
   writes nothing until you press **Correct them**. Close (or Enter) leaves
   everything as it was.
2. As a player, cast an innate spell, or any spell with midi-qol's auto consume
   on, while you hold a higher slot. The question opens; click a row.
3. Open the **Spellwright** button on the Spells tab to browse by slot.

Nothing else needs setting up. Players turn the question, the gain line and the
rings off for themselves in their own settings.

If a world has chris-premades spells that an older Spellwright corrected, the GM
is told once at load (and again only if that number changes); undo them from the
same window.

## Limits

- A spell dnd5e has no scaling data for (SRD Magic Missile's extra darts) is not listed in browse mode; it still upcasts
  through dnd5e's own dialog.
- A spell scroll made by dnd5e's Create Scroll copies the spell instead of linking it, so it cannot be forced.

## Beta, help and license

Runs on Foundry 13 and 14, dnd5e 5 and 6.

This is a public beta: back up your world before you install it. Spellwright was built with a lot of help from an AI assistant, code and words both. Report a problem on the repository's Issues page with your Foundry and dnd5e versions and any red lines from the console (F12).

Code under the MIT license (see LICENSE). Spellwright is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. Not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
