# Slugs development record

Hidden artillery game in the roadmap app, opened by typing `slugs` in Cmd+K search
(`SearchFilter.tsx`) or by an invite link carrying `?slugs=<room>`. Mechanics follow Worms
Armageddon where the Worms Knowledge Base gives numbers (`docs/slugs-mechanics-research.md`);
characters, art, names and signature weapons are our own.

## Current state (2026-12-04)

| Part | State |
|---|---|
| Rules, `src/slugsGameLogic.ts`: terrain, physics, slugs, 45 weapons, turns, wind, sudden death, computer player | Live (0717bb8) |
| Game screen, lobby, weapon panel, `slugs` search word, invite links | Live |
| Online rooms (`slugsSync.ts`, `onlineDriver.ts`, `slugsApi`), database rules under `slugs/` | Live, rules deployed to team-roadmap-1c30f |
| Renderer (`slugsScene.ts`, Phaser), land, backdrop, effects, instant replay | Live |
| Tests: 46 files under `src/__tests__/slug*` | Run on every change; outputs below |
| Sound | None, by decision |

Live on main by 7a2ed25 (2026-11-27 afternoon): the slug body redraw (2b6eb89); doubled fall
damage, with a slug thrown by a blast hurt on landing too; wind and air steering; players placing
their own slugs; easier menus with a random map by default. The rules changes split any match in
progress at the time until every player refreshed.

Live by 24a767e: blasts throw a standing slug out of its crater rather than back into it (a rules
change, so it split running matches the same way), and the sky's hairline fix below.

Live by d8fc257: online Random no longer deals a room the design it just played. The host draws
seeds until the design differs from the last game's (`nextSeed`); every client still reads the
design from the seed alone, so the database rules and older clients needed nothing new.

Working tree, for the next push: crates and utilities. A crate may parachute in between turns
(Crates on by default for a new room; rooms from before have none). It holds a weapon for the
finder's team, 25 health for the finder, or a utility. Utilities are switched on from the weapon
panel without ending the turn and last until the next turn: low gravity, fast walk, laser sight
(firearms only) and double damage (the turn's own blasts, not barrels, mines or crates). Rope and
jetpack join the classic set. A rules change, so it splits running matches until every player
refreshes. The computer player ignores crates and never picks a utility.

Working tree, for the next push: zip lines. The rules string a cable between two posts across a
gap where the land allows (`stringZips`, from the terrain and seed alone, so nothing new is saved
and the database rules need no deploy). A slug walks off a post towards its cable, or jumps into
it, to ride; left and right pull along, jump lets go. A blast can cut the cable or knock a post
down. Drawn by `slugZipLayer.ts`: posts with a stay and eye ring, a cable of short strips, a
trolley whose wheel turns with the distance ridden, and a cut or loosened cable that falls as a
chain of links, comes to rest on the land and swings away from later blasts. Drawing only; the
rules never see the chain.

Working tree, for the next push: mines carry a red lamp. Once armed, it flashes for 180 ms each
second, with a glow several times the mine's size, so a mine can be found on a zoomed-out map;
each mine's flash is offset by its id. Tripped, it blinks every 150 ms as before; a fizzled dud is
dark. A mine still arming is dark, so the light means it can be set off. Duds are only decided when
the fuse runs out, so the lamp gives nothing away.

Working tree, for the next push: mines, barrels, crates and shells drew off their place once the
zoom crossed a resolution step (the turn's zoom-in does). A Phaser image keeps the size its
texture had when it was made and places its origin by it, so a texture repainted at 4× the
resolution put the origin a quarter of the way out: a mine sat 15 px right of and 20 px below
where the rules had it. Each image now takes its texture's new size when it is repainted.

Live by bfed74f: a local match stops while the leave question is open (`hold` on the local
driver), so deciding costs no turn time. Online it cannot stop, and the clock runs on there.

Live by 1538049, from a play-through of all 28 weapons: the weapon and controls panels are near
opaque (`--plate-dense`), since at the strips' 72% the land and slug labels showed through the
weapon names. The panel's description follows whichever moved last: an arrow press drops the
pointer's hover until the pointer enters another cell, where before a resting pointer pinned the
text to the cell under it. A slug's name and health sit on the canopy's top while a parachute is
open, not across it.

Live by 7b4f5c8, 7e0bb2c and 0717bb8 (2026-12-04), the expansion TPS asked for in one sitting. Database
rules deployed first: main's, with the weapon code in `in`, `prev` and `h/$g/$seat/$c` widened from
`W[0-9a-z]` to `W[0-9a-zA-Z]`.

- Field sizes. `W` is no longer a constant: `FIELD_W` is small 1280, regular 1920, large 2880, the height
  stays 696, and every rule reads the width from the land (`widthOf(terrain)`). A regular field builds the
  first twelve designs byte for byte as before (`slugsField.test.ts` pins the hash). A large field at full
  density is wider than the biggest texture many phones take, so there the land is painted at the lower one.
- Sizes: tiny and huge beside small, regular, large, and a Wild mix.
- Maps: 23 designs (eleven new: cheese, tree, rooftops, ziggurat, letters, bowl, siege, gears, skeleton,
  antfarm, pirates). Ids are stored online by index, so new ones are appended. A builder scales a fixed span
  with `fit(a, W)`, which leaves 1920 alone.
- Grounds: 22 (twelve new, each with its own soil pattern and skyline: sweets, moon, jungle, dunes, autumn,
  scrapyard, seabed, graveyard, toybox, kitchen, rooftops, clockwork).
- Weapons: 45. Nine new at indexes 36 to 44 (conker, plughole, geyser, mudpie, boomerang, marble, harpoon,
  skimmer, bathtub), in the full set and in crates, never in Classic. The input code holds 62. The long
  shot's range is the field's width where that is more than 2400.
- Fixtures (`fixtures`: none, some, lots): plank bridges and jetties (terrain value `WOOD` = 4, broken like
  soil), ropes to climb (`cords`, `grip`, slug mode `climb`) and spring pads. Placed from the land and a hash
  of the seed, never the match generator. The computer does not use them.
- Outfits (`outfits`: none, team, mixed, ground): 28 hats and 9 costume pieces, dealt in `slugOutfits.ts`
  from the seed alone. Drawing only.
- Settings: gravity, blast size, fall damage, endless ammo, field, fixtures, outfits. All are `m/set` knobs,
  which the rules already allowed by shape.
- Setup: a picture of every map (`MapPicker`), built one a task so the screen stays live; 134 slug names
  and 40 team names; computer teams take a name from the pool, shown in the box before the match.
- Computer: aim and power error by level growing with distance, wind misjudged, ranging on a slug it shot
  at before, lapses at levels 1 to 3, a retreat to the safest spot it can reach, crates fetched, and five
  temperaments dealt one a team. Measured by the agent that wrote it on a loaded machine (seed 3, 12 maps):
  level 5's hit rate against level 1 went from 0.75 to 0.60, level 1's from 0.385 to 0.25. In mirror play
  levels 1 to 3 are not measurably less precise.
- Faces (`slugMood.ts`): eyes follow the action, a flinch when something is about to go off nearby, cheer
  and groan, dazed after a fall, a swell before popping. Drawing only; off under reduced motion.

Two faults went out in 7b4f5c8 and were fixed in the follow-ups. Growing the name pool from 36 to 134 added
98 draws on the match's generator before the slugs were seated, so every seed's seats, first team and wind
moved; names are now dealt by a generator of their own and the match's moves on by the old 35 draws
(7e0bb2c). The pass that seats enemies an eighth of the gap apart, added for six teams of eight on a small
field, ran on every width; it now runs only below the regular one (0717bb8). 4c01b74, from another session,
gives Twin forts its moat back on the small field.

Not done, or not seen: seven of the nine weapons, a walk across a bridge and a climb up a rope were never
done by hand in a browser (tests only); `docs/slugs-art-direction.md` does not cover the tipped-back hats;
the map picker's radios have no accessible name; the computer's three match-level thresholds in
`slugsCpu.test.ts` were changed without a completed run; play on the live site was not seen by the session
that shipped it, only the served bundle's contents.

## Architecture

- **Host:** Vercel (static site plus one serverless proxy, `api/proxy.ts`) and Firebase Realtime
  Database reached through that proxy. No always-on server exists, and Vercel functions cannot hold
  WebSockets.
- **Lockstep (Swarm's model):** every client runs the same integer rules from a shared seed; each
  seat writes only its own tick-stamped inputs; the database rules check the shape and order of
  each write. No client reports damage or results.
- **Rules:** fixed point (65536 per px), 50 ticks/s, integer sine table, seeded generator stored in
  the state. The computer player's inputs are computed inside the tick. Map 1920 × 696 world px.
- **Drivers:** `driver.ts` is what the screen runs a match through; `localDriver.ts` (computer or
  same keyboard) and `onlineDriver.ts` implement it, so the screen never advances the rules itself.
- **Drawing:** Phaser 4.2.1, lazy-loaded with the game only (measured 2026-11-27:
  `phaser.min.js` 1,375,976 bytes, 354,610 gzipped). Slugs, land and effects are painted with
  canvas 2D (`slugArt.ts`, `slugBackdrop.ts`, `slugFx.ts`) into textures Phaser shows. Phaser runs
  none of the rules; the replay re-runs the rules on a copy and never touches the match.

## Decisions

| Date | Decision | Why |
|---|---|---|
| 2026-11-27 | Online play uses Swarm's model, not Colyseus | No always-on host exists; Swarm's reconnect handling is already tested |
| 2026-11-27 | No sound | TPS, twice |
| 2026-11-27 | Phaser for drawing | TPS asked for the better visual quality and performance; WebGL gives shaders, many particles and smooth zoom |
| 2026-11-27 | Teams told apart by a team-colour neck band, hat and label; one natural slug colour | Visual critique C3: with the team only in the label colour, teams could not be read at overview or against red and blue skies |
| 2026-11-27 | Fall damage at the source's setting 2 (`FALL_COEF` 100) | TPS: "Fall damage needs to be inc". At 1, a 300 px drop cost 12 hp |
| 2026-11-27 | Random map by default | TPS: "make the menus easier, random maps by default" |
| 2026-11-27 | Random never repeats the last design, online by the host redrawing the seed | One design in 12 came up twice running; a seed redraw needs no database or rules change |
| 2026-11-27 | Crates and four utilities; rope and jetpack in the classic set | Asked for a more exciting game, logical: a reason to move between turns, and turns that combine moving with firing |
| 2026-11-27 | Crate numbers from the source: at most 5, 64 px gap, 25 health, kinds 20/10/10, utility weights, no infinite-ammo weapons, no health in sudden death. Ours: a crate on half the turns, 12 px box, dropped 160 px above where it lands, equal weapon weights, a broken weapon crate goes off | Research section 5 gives the first set; the source's bag total is not given |
| 2026-11-27 | Crates are a room setting that old clients refuse (`crates=1`) | A client without crate rules would run a different match from the same seed |
| 2026-11-27 | Zip lines strung by the rules from terrain and seed, no new act or saved field | Every client finds the same lines from the seed, so online rooms and the database rules need nothing new |
| 2026-11-27 | A cut cable's fall is drawn, not ruled: a 6 px link chain stepped at the rules' gravity, 40 constraint passes | At 10 passes a 280 px cable stretched 6% as it hung, visibly too long; 40 keeps it within 2% |
| 2026-11-27 | Armed mines flash a red lamp, not only tripped ones | TPS: "mines need red flashing lights so i can see them" |
| 2026-11-27 | A room carries the rules it is played by (`rules=N` in `m/set`), and a client plays only a room carrying its own | Room 8WBG split: a tab open since before the 13:56 deploy ended game 1 at tick 25078 with b the winner, while the other tab, on the new rules, began a's turn with a's team alive. N is a hash of the minified online driver and all it imports (vite.config.ts `slugsRules`), so a comment leaves it alone and any rule change moves it. The host's lobby moves a room onto its own number; a guest on another number cannot be ready. Clients from before the gate refuse stamped rooms as a newer version |
| 2026-11-30 | Three slug sizes (small, regular, large), a setup knob; new setups start on Mixed, rooms with no knob stay on one size | TPS: "different sized worms some faster than others or jump higher". Two a team get one small and one large, so no team's mix is better |
| 2026-11-30 | Sticky grenade, puffball, salt bag, hailstorm: from the start with the All 32 set, from crates in Classic | TPS: more weapons, sticky grenades. Classic stays the set players know |
| 2026-11-30 | No more weapons without a wider input code | An input names its weapon in one base-36 digit and all 36 are now taken |
| 2026-11-30 | The computer does not salt a slug already salted | The second bag does nothing |
| 2026-11-30 | New setups start on All 32, and a setup saved before sizes is moved to it once; DEFAULT_OPTIONS and rooms with no knob stay on Classic | TPS: "start on All 32". Every browser that has opened Slugs holds a saved Classic, so the default alone would reach nobody who plays |
| 2026-12-04 | Field width follows the land (`widthOf`), three widths, one height | TPS: map sizes. A constant `W` was read by every rule; the land's own length cannot disagree with it |
| 2026-12-04 | Weapon code widened to 62 letters, rules deployed before the code | TPS: more weapons, and all 36 were taken. Indexes 0 to 35 encode as before, so a room in play is not split by the code alone |
| 2026-12-04 | Anything dealt per match (names, tempers, outfits, fixtures) takes a generator of its own from the seed | A longer name list moved every seed's seats through the shared generator and turned pinned tests red after it was live |
| 2026-12-04 | Lobby tests leave `MapPicker` out | It builds two dozen lands under fake timers: 3 to 4 s a test against a 5 s limit |

Fall damage by drop, before and after: 150 px 2 to 3, 200 px 5 to 10, 300 px 12 to 23,
400 px 17 to 33, 600 px 25 to 50, at the speed cap 67 to 134.

## Physics rules (2026-11-27, live since 1538049 at TPS's call, still for TPS to check)

TPS asked for the physics to feel like Worms Armageddon. A bench of scripted scenes on the rules
as they stood found these gaps:

| Scene | Before |
|---|---|
| Slug blown onto a 30° slope, nudged downhill at 1 px/frame | Stopped after 28 px: no gravity acts along a slope while sliding |
| Slug landing after a blast | Stops dead vertically on any landing: no bounce |
| Grenade dropped onto a 30° slope | Rests where it lands, never rolls down |
| Mine dropped onto a 30° slope | Same: rests where it lands |
| Rope: reel in at the bottom of a swing for 10 ticks | 7.56 px/frame, against 7.60 not reeling: reeling gives no speed |
| Bazooka straight up, full power | Rises 1199 px (the source: about 1200). Already right |

The rules below fix those. "Source" means the Worms Knowledge Base figure in
`docs/slugs-mechanics-research.md`; "ours" means the source gives no number and we chose it.

1. **A thrown slug bounces.** When a slug thrown by a blast or a blow meets land, its speed into the
   surface is reversed and cut to a fraction (ours), measured against the slope it hit, not just up
   and down. A hard landing bounces again; a soft one turns into a slide. A slug that jumped or
   walked off a ledge still lands without bouncing, as now. Fall damage counts every hard impact,
   by the source's formula.
2. **A sliding slug feels the slope.** Ground friction 0.96 a frame (source), plus gravity along the
   slope, so a slide speeds up downhill and slows uphill. It stops once it is slow on ground gentler
   than a hold angle (ours). On a steeper slope it keeps going, and a slope that ends in water
   drowns it. A slug standing on a slope never slides; only a thrown one does. A slide climbs at
   most 1 px a pixel (source). Against a wall it bounces back as a flying slug does, rather than
   stopping dead. A slide that runs off a ledge falls as a thrown slug: no steering.
3. **Grenades and other bouncing shots roll downhill.** They bounce off the slope's own angle (as
   now), and they come to rest only on ground gentler than the same hold angle, or wedged in a notch.
4. **Mines bounce off the slope and slide down it**, as a high-bounce grenade does (source). Today
   they bounce only straight up or sideways.
5. **Oil barrels only fall.** The source says drums move only vertically. Ours are thrown sideways
   by blasts today. This is a visible change, so it is listed for TPS to confirm.
6. **Reeling in on the rope speeds the swing up, and paying out slows it.** The slug keeps its
   turning momentum as the rope shortens (physics; the source does not give the rope's integration),
   up to the source's 16 px/frame rope cap.
7. **Unchanged:** gravity 0.24, the 32 px/frame cap, wind, jump speeds, the walk, fall damage's
   formula and setting 2, how hard a blast throws.

Numbers, as set in `src/slugsGameLogic.ts`:

| Number | Value | From |
|---|---|---|
| Gravity | 0.24 px/frame², halved under low gravity | Source |
| Ground friction on a slide | keeps 96% a frame | Source (a slide is slowed 4% a frame) |
| Grenade bounce along / off the ground | 96% / 60% high, 30% low | Source |
| Hold angle | 1 in 2, about 27° | Ours |
| Slug bounce off the ground | keeps 30% of the speed into it | Ours |
| Slug flies on off a bounce | only if 1 px/frame or faster off the ground | Ours |
| Slide stops | under 0.5 px/frame on ground that holds | Ours |
| Wall or roof bounce | keeps 40% | Ours |
| Rope reel | 2 px a frame | Ours |

How "holds" is decided: the land's height 4 px either side of the thing's feet (searched up to
8 px up or down). Over those 8 px, a drop of under 4 px holds. The first version read the slope
from the circle-estimate normal used for bounces, but that reads a 30° slope anywhere from 0.29 to
0.71 depending on where on the pixel steps the thing sits, so a grenade could rest on it. The height
test gives 20° always holds and 30° never does.

A mine or grenade on steep ground that is creeping into the land at under 1 px a frame is lifted
1 px off it rather than stopped. Without that, a mine's box caught on every pixel step of a 30°
slope and stalled half way down, and a jar could wedge on a 45° face.

Coming to rest. Each rule below was added for a case that held a turn open for ever, found by the
sweeps and the red team listed under Tests performed:

- A mine or shot that went nowhere in a tick is held, whatever the slope says. Its speed can settle
  into a loop that the bounce takes off and gravity puts back each tick (a mine on a steep face of
  the forts map; a grenade wedged on the wreck map).
- A shot rolls on only if the land faces the way the heights fall. On the flat lip of a cliff the
  heights alone call it steep, and a grenade bounced straight up there for ever (canyon map).
- A mine or shot that is wedged (its next step is blocked and it went nowhere) counts land
  diagonally below it as ground. In a V, or beside a 1 px spike, it is held from one side with
  nothing straight under it. Only when wedged: letting any slow mine or shot rest on a corner it
  passes stops it short of where it slid before.
- Mines and barrels are set down at the start only on ground that holds. Before, in 247 of 360
  idle matches something slid before anyone had moved, and in 42 of them a slug was hurt.

Research notes (`docs/slugs-mechanics-research.md`):

- Worms do not bounce off the ground in default WA (they do with the RubberWorm scheme), though
  they do rebound off walls. **Rule 1 goes beyond default WA**: a thrown slug bouncing is our
  choice, for TPS to keep or drop.
- WA skips fall damage on the first landing after a blast. Ours counts it, as TPS decided earlier.
- The bat's launch speed works out to about damage ÷ 2.4 px/frame (inferred from the 643 px flight
  distance, not stated in the source). The spade here flies about 668 px, then slides.
- Drums moving only vertically is in the source, so rule 5 matches WA.
- Not found: how mines behave on slopes, and any formula for how hard a blast throws or how it
  falls off with distance. Blast push is a separate setting in WA.

Before and after, same bench:

| Scene | Before | After |
|---|---|---|
| Slug blown onto a 30° slope | Stopped part way | Slides on and drowns at tick 72 |
| Nudged downhill on 30° at 1 px/frame | Stopped after 28 px | Slides to the water by tick 174 |
| Grenade dropped onto 30° | Rests | Rolls into the water by tick 146 |
| Mine dropped onto 30° | Rests | Slides into the water by tick 104 |
| Rope, reel in 10 ticks from the bottom of a swing | 7.56 against 7.60 | 8.73 against 7.60 |
| Bazooka straight up | 1199 px | 1199 px |

## Weapon naming rule

Generic artillery weapons keep plain names (bazooka, grenade, shotgun). Weapons recognisable as Worms'
own (banana bomb, holy hand grenade, sheep, concrete donkey, old woman) are not copied; where the
mechanic is worth having it gets an original name and look (seedpod, jar, snail, millstone).

## Tests performed

| Date | What | Result |
|---|---|---|
| 2026-11-27 | slugArt + slugFx tests, tsc, vite build, on HEAD with only the art files copied in | `Tests 44 passed (44)`, tsc clean, built in 5.17 s |
| 2026-11-27 | Fall tests in slugsGameLogic | `Tests 7 passed \| 65 skipped (72)` |
| 2026-11-27 | Mutation: dropping the blown-slug landing damage | Blast-landing test failed, as it should |
| 2026-11-27 | Mutation: chamfer diagonal cost 4 to 5 | "charges 4 for a diagonal step to air" failed, as it should |
| 2026-11-27 | Slug body at 16×, every pose both facings, hats, held weapons; then a live match | Checked by eye in Chrome |
| 2026-11-27 | All 11 slug test files, one at a time, on live commit 7a2ed25 in a clean worktree | Each `Test Files 1 passed (1)`; slugsMaps alone takes 181 s |
| 2026-11-27 | Sky hairline: a pixel detector on the game canvas, frames sampled every 0.3 s from match start | Before rounding the layer offsets, 35 of 43 frames had the line; after, 0 of 100 |
| 2026-11-27 | tsc and all slug test files on the working tree with the knockback and sky changes | tsc clean; `Test Files 11 passed (11)` |
| 2026-11-27 | slugsSync + slugsApi tests with `nextSeed`, tsc | tsc clean; `Tests 46 passed (46)` |
| 2026-11-27 | Mutation: mapOf without the hash mix | "draws every design" failed on seeds that are multiples of the design count, as it should |
| 2026-11-27 | Mutation: nextSeed without the redraw | "never deals a room the design it just played" failed, as it should |
| 2026-11-27 | Leave question in a local match, in Chrome | Before: the turn clock ran on under it, 45 to 36 while deciding. After: held at 45, and counting again on Keep playing |
| 2026-11-27 | slugsLocalDriver + slugsReplay tests, tsc, on live d8fc257 with only the hold files copied in | tsc clean; `Tests 11 passed (11)` |
| 2026-11-27 | Mutations on the hold: release keeps the old clock; held frames hand back the last events; hold ignored | Each failed its test (`expected 109 to be 99`, `expected [ { k: 'turn', id: 2 } ] to deeply equal []`, `expected Set{ 300 } to deeply equal Set{ 50 }`) |
| 2026-11-27 | Crates and utilities: `describe('crates')`, `describe('utilities')` in slugsWeapons, slugsSync settings | Pass; full outputs pasted in the session that shipped them |
| 2026-11-27 | Mutations on crates and utilities: cap `>=` to `>`, option ignored, health in sudden death, no gap check, gift to the playing team, weapon crate never goes off, utility spent twice, low gravity off, fast walk off, jetpack let go on switch-on, weapon not put back, double not applied, double on barrels, crate setting decoded as always on | Each failed its test. One survived: landing row off by one, which is equivalent (the crate falls 1 px and rests in the same place) |
| 2026-11-27 | Red team of crates and utilities, by experiment on a copy | Six findings, five fixed: a utility switched on while flying the last jetpack put a bazooka in hand, so fire shot it instead of switching off; double damage skipped a mine laid that turn; a blast-shoved crate kept its parachute; found health was clipped off the team bar and cancelled damage in the replay trigger. Sixth, old clients joining a classic-set room without crates, goes to the rules-version gate |
| 2026-11-27 | Mutations on those five fixes (bazooka back in hand, laid mine undoubled, every mine doubled, laying unmarked, laying never forgotten, chute kept, every chute cut, health cancelling damage, bar clipped) | Each failed its test |
| 2026-11-27 | slugsZip (rules) and slugZipLayer (drawing) tests | `Tests 20 passed`; `Tests 9 passed (9)` |
| 2026-11-27 | Mutations on the zip chain: 1 and 10 constraint passes, no land check, x left to slide on contact, pinned end stepped, blast kick reversed, no gravity, no damping | Each failed a test. One survived and is equivalent: kicking the pinned end, which no step ever moves |
| 2026-11-27 | Zip lines in Chrome, spires map, at 8× zoom | Cable meets each post's eye ring once the images take their texture's size; before, posts stood 12 px right and 5 px low of their eye |
| 2026-11-27 | Mine lamp: `describe('mine lamp')` in slugArt | `Tests 5 passed`; mutations (dud lit, arming lit, flashes in step, longer flash, slower trip blink, glow always) each failed |
| 2026-11-27 | Mine and object images after a zoom from resolution 2 to 8, in Chrome | Before: image width 80 against a 320 px texture. After: 320 against 320, mines on the ground where the rules put them |
| 2026-11-27 | All slug test files on the working tree | `Tests 4 failed \| 471 passed (475)`; the four are slugsReplay "no replay of the kind wanted", which fail the same with zip lines switched off |
| 2026-11-27 | Start to first frame, local match, Chrome on this Mac | Canvas at 241 ms, HUD at 750 ms; the gap is the theme's sky colour, not black, so no loading screen added |
| 2026-11-27 | Play-through in Chrome, every one of the 28 weapons fired or used at least once | Three findings, all fixed: panel see-through, description stuck to the hovered cell, name across the open canopy. Spud's 15 hp in the parachute turn was a fall before Space opened it |
| 2026-11-27 | Chute probe: 1,158 parachute drops across every map and several seeds, landing hp read on dry land | 0 lost health; the 215 that lost any were drownings or drift off the map |
| 2026-11-27 | slugsWeaponPanel (new, jsdom) | `Tests 3 passed (3)` |
| 2026-11-27 | Mutations on the panel: hover kept on an arrow press; description always the cursor | `expected 'Grenade' to be 'Shotgun'`; two failed, `expected 'Bazooka' to be 'Grenade'`, `expected 'Shotgun' to be 'Mortar'` |
| 2026-11-27 | Panel, description and canopy label, in Chrome | Checked by eye: panel opaque, Right after hovering Grenade shows Homing missile, label above the canopy and back on the head on landing |
| 2026-11-27 | 25f65ed with only the panel, CSS and label hunks: tsc -b, vite build, eslint, slop-check, all 13 slug test files one at a time | Each exit 0; slop-check `4 file(s) scanned, clean`; every file `Test Files 1 passed (1)` |
| 2026-11-27 | Live ce43c43 in a clean worktree: tsc -b, vite build, full vitest | tsc and build exit 0; Vercel both projects "Deployment has completed". `Tests 10 failed \| 3585 passed (3595)`: all Swarm (swarmBuildStarts, swarmBuildings, swarmFloodPowers, swarmPieces), failing the same on 25f65ed, plus two files that need a `.env` the worktree lacks |
| 2026-11-27 | Replays of 8WBG's inputs on the rules before and after 13:56, and two clients at uneven pace on the live rules | Old rules: over at tick 25078, a wiped out, b at 48/72/17/89/100 hp. Live rules: tick 25078 is a's turn, a at 100/32/100; both paced clients matched the reference on every tick checked, so the rules themselves agree |
| 2026-11-27 | Rules gate: `describe('slugs rules version')` in slugsSync, slugsLobbyRules (jsdom), on 7b9b597 | tsc -b exit 0; all slug test files `Tests 489 passed (489)` |
| 2026-11-27 | Mutations on the gate: sameRules always true, by substring, no lockstep check, decode refuses `rules`, stamp dropped, Ready and Start ungated, restamp of a room being made, guest restamps, no restamp, room created unstamped | Each failed at least one test |
| 2026-11-27 | Rules hash: twice, from another path, with a comment added, with one `Math.floor` made `Math.ceil` | 2154, 2154, 2154, 8968. Live bundle of 7b9b597 carries 8970, the same as a local build of 7b9b597 |
| 2026-11-27 | Live room XX3Q, made on 7b9b597 | `set` ends `rules=8970`; both seats' promises went 37.7k to 38.7k ticks in 20 s, within 50 of each other |
| 2026-11-27 | Physics bench and slugsPhysics (new): slides, bounces, rolling, rope, coming to rest | `Tests 21 passed (21)`; with slugsJarRest, slugsWeapons, slugsGameLogic, slugsReplay on 9abf174 `Tests 221 passed (221)`; all slug files on the working tree `Tests 493 passed (493)`; tsc and vite build exit 0 |
| 2026-11-27 | Sweeps on the live rules: 360 idle matches (12 maps × 30 seeds, mines 12, barrels 4); 36 matches CPU 3 against 5 with every weapon; 900 grenades dropped on every map | Settle stuck 0, objects moved before turn 1 ends 0, slug hurt 0 (before placement on held ground: 247 and 42); 36 of 36 over, longest settle 531 ticks; 0 of 900 never rested |
| 2026-11-27 | Red team by experiment: 1,592 shaped scenes (wall corners, shafts, V notches, jar and mine) and 2,700 random drops over 9 seeds, low gravity in 3 of 10 | 0 stuck. Before the wedged-corner rule: a mine in a 10°/70° V, 1 of 196; a jar beside a 1 px spike in low gravity, 4 of 300 on seed 9 |
| 2026-11-27 | Mutations on the rest rules: placement anywhere; no went-nowhere rest for mines, for shots; heights alone decide steep for shots; no corner for wedged mines, for wedged shots; corner without being wedged for mines, for shots | Each failed its test. Mine rollsOn was tried and dropped, as no scene needed it |
| 2026-11-30 | Dead connections: Vercel log of room 9NEB over 22 min | No refused writes; one player's writes missing nine times, 23.3 to 24.2 s each, read then as a dead connection the browser kept. Reads and writes now race a second connection. It did not cure it: see room S3ZM below |
| 2026-11-30 | Mutations on the second connection and its timings (20) | 17 failed a test. Open: rejecting on the first lane's failure, the quiet test's clock, QUIET_WAITED_MS halved |
| 2026-11-30 | slugsBarrels, slugsStrikePlace (new) | `Tests 14 passed (14)`; `Tests 10 passed (10)`. 3e2a843 recorded 17 and 14 mutations each failing a test: wrong, see below |
| 2026-11-30 | Level 1's damage as a share of level 5's, six seeds × 12 maps | Live rules 0.31 to 0.42, these 0.19 to 0.52; level 5 won 11 or 12 of 12. Its test now pools two seeds |
| 2026-11-30 | The barrel and strike mutations again, with a runner that must first pass unmutated | The old runner's copy lacked `tsconfig.api.json`, so every run failed whatever was mutated. Really 23 of 31 failed a test, 7 survived (slope beside a barrel ×3, stepping down onto one, the jetpack on one, the column clicked, spacing on crowded land) and 1 had never matched the code. Tests added for the 7, the pattern corrected: 31 of 31, `Tests 19 passed (19)` and `Tests 18 passed (18)` |
| 2026-11-30 | Mutations on the new weapons and sizes (51), same runner | First 44 of 48; after tests for the gaps 51 of 51, control `Tests 43 passed (43)` |
| 2026-11-30 | Local match in Chrome, desktop and 375 px | Sizes 80, 100 and 130 health; sticky on a slope 34 damage; puffball threw a slug and a crate; salt label; hail 100 to 71. No console errors |
| 2026-11-30 | All slug files before release, on a machine loaded 22 to 35 by other work | `Tests 2 failed | 600 passed (602)`: a 5 s time limit and the thinking-time percentile. The two files again on their own: `Tests 101 passed (101)` |
| 2026-11-30 | The computer's thinking per tick, level 5 against 5, 12 maps, 3e2a843 and this alternately, loaded machine | 99th percentile 27 to 61 ms and 32 to 115 ms; the 115 came as the load rose to 40. No difference beyond the noise shown |
| 2026-11-30 | Solid bed, foot grip, 5 s cap on one slide: 120 matches of computers a row, 4 slugs each, all weapons, mixed sizes, no mines or barrels, on dca6721 and on this | Slugs drowned: level 1 79% to 57%, level 3 84% to 62%, level 5 84% to 62%. Of those, through a dug bed 26, 33 and 35% to 0. Longest settle 408 ticks at level 3. Sky, spires and archipelago hardly change (level 1: 97, 90 and 87%). Level 1 matches went from 7.0 to 8.8 minutes, level 3 from 2.1 to 2.8 |
| 2026-11-30 | The bed without the grip, level 3 | 65% drowned against 62% with it: the grip's share is within noise. A grip that took 2 px a tick off every throw was dropped, as a slug fell back into its own crater |
| 2026-11-30 | Reversed on purpose: the rim shove of a standing slug (a743795) | A push of 2 px a tick or less no longer moves a slug that is standing or sliding; its three tests were rewritten |
| 2026-11-30 | Maps before and after, 12 maps × 7 seeds | Ground identical, hash 210457868 |
| 2026-11-30 | Mutations on bed, grip and slide cap (17), on a copy, green control first | 17 of 17 failed a test, control `Tests 14 passed (14)`. An earlier run had a red control and, stopped halfway, left a mutation in the source; the source was restored from the benched copy and the suite run again |
| 2026-11-30 | slugsReplay: seed 2 to 6 for the person's turns, seeds 1 to 16 played | No replay differed from its match. On seed 2 the person now drowns without firing, so there is no shot to show. Five mutations of slugsReplay each failed a test, control `Tests 10 passed (10)` |
| 2026-11-30 | tsc, eslint, build, full suite with placeholder Firebase values and a 120 s default test timeout | Each exit 0; `Test Files 114 passed (114)`, `Tests 3734 passed (3734)` |
| 2026-11-30 | Vercel log of rooms ZA3W and S3ZM, with the second connection live | Seat b's writes missing 23.3 to 26.6 s, seven times counting one of 44.1 s; nothing arrived on either connection. The cause is not proved. Likely something on b's own network holding everything bound for Vercel |
| 2026-11-30 | A third way, straight to the database, for reads, writes and the stream; the stream renewed at 280 s; each stall kept in `localStorage['slugs-stalls']` | Firebase allows the site's origin for GET, PUT, the ETag headers and event streams (checked with curl). A network that blocks Firebase, which is why the proxy exists, gains nothing from it |
| 2026-11-30 | Two Chromium players on production builds, every `/api/db` request of b's held for 24 s, database stand-in on another port | b's longest time between writes: 03b0d14 24.0 s; this 2.1 s with the database reachable, 24.0 s with it refusing or hanging. Both recovered after. Invites opened while locked, the only change to the copies built |
| 2026-11-30 | Mutations on the third way, the renewal and the stall lines (42), on a copy, control before and after | First 36 of 43: one had not compiled, one showed a redundant condition, since removed, and five showed gaps. After tests for those, 42 of 42, control `Tests 32 passed (32)` |
| 2026-11-30 | A stall pauses the match instead of costing a turn | A seat whose writes have not landed for 4 s stops its own turn and counts 3 s back in once they do; catching up no longer runs past the furthest promise, which could eat the turn after it. Nobody is forfeited for silence mid-match: after 90 s the players waiting are offered ending it as a draw (two teams) or the computer taking over (more). Two Chromium windows, 24 s stall: the clock held at 36 throughout and resumed from there, on own turn and on the other's. The note is announced to screen readers, the offer has a key (E), 44 px targets and an alert dialog, read at 375 px. 37 mutations on a copy all caught, control 66 passed before and after. Not done: closing the tab no longer forfeits, so a player losing can leave that way for a draw; a reload inside the 4 s unsent window redoes those seconds. |
| 2026-12-04 | The red team's fixes (394c64f, never on main) merged onto c45684d as e120ae3: 23 conflicts, main kept wherever they differed | Its automatic forfeit of a seat that writes but sends no inputs now feeds the 90 s offer instead, and its tests were rewritten to that. Full suite `Tests 1 failed / 4086 passed (4087)`: the one is swarmBuildings' 5 s limit, which fails the same on c45684d at load 15. 10 mutations (the no-inputs stall, its own-inputs check, its clock over a sleep, the forfeit latch, the closed and away notes, attacks-only tally, Enter skips placing, the go-on question holding the field, the blown shot): first 7 caught; tests added for the sleep and the question, and the blown-shot test moved to a blast that throws without hurting (a hurt ended the turn and hid the rule); then 10 of 10. Match rig 56/56 on the new rules; page rig WebKit 21/21, Chromium 20/21 then every case passed on a rerun. Local match at 1280 and at 375 px touch: dialog buttons 44 px on touch, key hints hidden there, no console errors |
| 2026-12-04 | The expansion (7b4f5c8, 7e0bb2c, 0717bb8) | 7b4f5c8 was pushed by a second session before the checks had finished, at TPS's word there; what follows was run after. Every Slugs test file but slugsCpu in one run on 0717bb8: 43 files passed (1,070 tests) and two did not, both from tests and not the game: `slugsReplay` 4 of 10 failed because the scripted person's match on seed 6 no longer has a shot worth showing against the computer as it now plays (moved to seed 5, which has two: 10 of 10), and `slugsRedTeamOnlineSync` never finished because its random inputs drew weapon letters from 36 for a list of 45, writing `Wundefined`, which no client reads (given the 62 letters: 22 of 22 in 56 s). `slugsCpu` alone on 0717bb8, by a second session: 28 of 28 in 518 s, think time per tick median 5.70 ms, p99 68.6 ms, worst 551 ms, against 3.44, 22.6 and 56.4 ms on f8de4d5 run beside it (not the same matches; the limit is 80 ms). eslint over every changed file: 0 errors. `tsc -p tsconfig.app.json`: clean. Vercel built all three; live rules read back equal to the repo's. Each agent mutated its own guards on a scratch copy (weapons 15, computer 7, outfits 5, maps 3, all caught); fixtures and the field-width work had none run. In a browser, on a local build: the map pictures, a Siege match on a large field with fixtures and outfits, conker, plughole and geyser fired; no console errors |

## Next task

The computer's think time: p99 went from 22.6 to 68.6 ms a tick with one tick of 551 ms (see the
2026-12-04 row above). Find whether the new planning work is spread a piece a tick, and whether
`widthOf` inside `solidAt` costs in the shot rehearsal. Then a look by hand at the seven weapons, the
bridge walk and the rope climb that only tests have covered.
