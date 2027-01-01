# Lumi-Town: handler guide

Lumi-Town is Lumi Pet and the Lumi minigames (ported from erinne) at **`/lumipet/`** on the Lumi Games server
(port 7172). Players log in with Discord (members of the server only). Every coin is real SadGirlCoin (SGC).
Developers: the internal API is `src/lumi/CONTRACT.md`; the plan is `docs/plans/lumi-games-port.md`.

Status (2026-11-19): **fully ported, waiting for Doll's test pass** (branch `feat/lumi-town`, from erinne `43a24f4`).
`npm test` runs 544 tests, including an end-to-end smoke (`tests/lumi/e2e_smoke.test.mjs`) that plays every game
through the real server with three fake players and checks every SGC move.

## The games

| Page (`/lumipet/<slug>`) | What | Server code |
|---|---|---|
| `lumi-pet` | Lumi Pet: care, snacks, toys, closet, capsules, her flat, room mode, moving boxes | `src/lumi/pet/` |
| `dungeon-classic` (Dungeon Classic, the first Lumi Dungeons; its address was `lumi-dungeons` until 2026-12-31) | battles, skills, mods, dungeon trips (Sokoban, lights, runes...), tales, co-op parties of 3 | `src/lumi/dungeon/`, `src/lumi/party/` |
| (no page: the BBS) | Lumi-Dungeons as a MUD: a shared tavern and shared floors for callers of the SadGirlComm BBS, see below | `src/lumi/mud/`, `src/lumi/routes/mud.js` |
| `lumi-dungeons` | Lumi Dungeons: the MUD's world with real graphics, see below | `src/lumi/mud/scene.js`, `src/lumi/routes/mud.js`, `src/lumi/views/dungeon-world.js`, `public/lumi/dungeon-world/` |
| `lumi-garden` | Lumi's Garden: plots, seeds, starpowder, the coin press | `src/lumi/garden/` |
| `lumi-town` | Lumi Town / Lumi City: walk about, local chat, emotes, visit flats (their doorstep shows their front door: knock, or walk in where it's open; knocking needs them home), guestbook, plots and real estate | `src/lumi/town/`, `src/lumi/city/` |
| `prism-drop`, `lumi-launch`, `lumi-soft` | minigames (the server rolls Prism; Launch and Soft are replayed with the page's own `rules.js`) | `src/lumi/minis/` |
| `teacup-tower`, `breakout` (Yarn Pop), `snake` (Lumi Conga) | arcade, solo runs and showdowns (race rooms with watcher bets) | `src/lumi/arcade/` |

**No hub:** `/lumipet/` goes straight to Lumi's house. Every game is reached from inside Lumi Pet: walk into Lumi Town
and use its buildings: the **Arcade** (Yarn Pop, Lumi Conga, Teacup Tower, Prism Drop, Lumi Launch), the
**Lumi-Soft field**, the **Tavern** (Dungeons), the **Garden gate**, the **Market**, the **Real-estate office**, and
**Lumi Heights** (flats). The **Casino** (Lumi's Lounge) opens LumiBot's own casino tables on the Lumi Games app
(`/games/slots`, `blackjack`, `holdem`, `horseracing`: Momiji Casino, its own Discord login). The **Retro café** is closed.
**Sign out** is the last row of the settings list in Lumi Pet (and in Dungeons and the Garden): choose it twice and it
POSTs `/lumipet/auth/logout` (ends the session, clears `lumi_sess`) and goes to the Sign in page.

### Her moves: move points, Attack and Magic (Doll, 2027-01-01, SLB-20)

- **Move points** replace the old "four moves". Every attack and spell has a cost, 1 to 6 (`points` in `src/lumi/data/battle.json`),
  and she takes along whatever her points allow: 5 at level 1 and one more every three levels (level 9: 8, level 30: 15, level 50: 21).
  The two numbers are `MOVE_POINTS` and `MOVE_LEVELS` in `src/lumi/dungeon/lumibattle.js`. They are not skill points: those are spent to
  *learn* a move, move points only say how many she *carries*, and changing her mind is free.
- **Pounce is always with her.** It costs no move points and no MP, and can't be put away. Exactly one basic move must cost 0; the bot refuses
  to start with a `battle.json` that says otherwise.
- **In every fight** her moves stand in two menus, **Attack** and **Magic** (`magic` in `battle.json` decides). A menu stays open for the
  next turn; Back, Esc or B closes it. That goes for the Battle tab, dungeon fights, parties and the couch, the police in Lumi City
  (`strikes` in `public/lumi/lumi-pet/battle-ui.js` makes the rows for all of them), and Lumi-Dungeons (`src/lumi/mud/menu.js`).
- **Choosing them:** Battle > Moves, the Skills page, or the Lumi book. A newly learned move comes along by itself if it fits.
- **After a change of costs** nobody loses a move: a Lumi over her budget keeps what she carries, but can add nothing until it fits again.
- Every carried move is also an ability in Lumi's garden, so a Lumi with many small moves has more of them there, too.

### Walking in Lumi City

Out on the streets she walks from tile to tile, as in Lumi-Dungeons: one press is one tile, a held arrow walks on at the
same pace (122 ms a tile), and she always stops in the middle of a tile. Two arrows at once: the newer one counts, and at
a wall she goes along it. A click, "Go to…" and a TV remote walk the same tiles. Inside a place she still walks freely:
those rooms are seen from the front. The rules are in `public/lumi/lumi-pet/city-map.js` (`PACE`, `snap`, `way`, `stride`,
`path`), the walking itself in `game.js` (`cityTick`), the map in `src/lumi/data/city.json`.

### Lumi City on a phone (landscape, 2027-01-01)

Held sideways, a touch screen gets a D-pad on the left and A, B, X, Y on the right, in Lumi City and in her flat:

- **D-pad**: walks her (eight ways), moves through a list, and plays the minigames at work. Sliding the thumb is enough.
- **A** uses what's in reach (its label says what) or chooses; **B** goes back; **X** says something; **Y** is Go to…
- **⛶** is full screen, which also keeps the phone sideways (Android; iPhones don't offer it). Tapping the ground or a door still works.
- Held upright the page is as it was, with an offer to turn it ("Stay like this" puts it away for this visit).

Code: `public/lumi/lumi-pet/thumbs.js` (the controls are one more gamepad for `gamepad.js`, so the game's own rules aren't touched) and
`thumbs.css` (the look, under `data-thumbs="true"`). Tests: `tests/lumi/city_thumbs.test.mjs`, and in a real browser with pictures:
`node scripts/look/city-thumbs.mjs FOLDER city|work|phones`. Lumi-Dungeons and the garden keep their own touch controls.

### Decorating your plot (Lumi City)

Once you own a plot (buy it on the spot at its FOR SALE board, or at the **Land for sale** counter in Lumi Realty, Downtown):

- **Decorate my house** 🎨 is on the lower bar anywhere out in Lumi City. It opens one list:
  - the **House** style (30 styles)
  - the five yard spots: fence, mailbox, path, lamp, ornament
  - the Keepsake Capsule.
- The same list is in the office too: Land for sale → **Mine: …** → **Decorate my house**. With more than one house,
  the lower bar's button asks which one (at a house's own door it means that one).
- **Preview card** (added 2026-11-20): in the Realty lists, the highlighted row is drawn on your own plot in a card:
  - top-left on a wide screen, top-middle on a phone
  - for house styles, yard pieces (🔒 capsule-only ones too), land for sale (a new plot comes with the Starter
    Cottage) and neighbours' listings
  - the caption shows the price in SGC, "Yours", or the capsule rarity
  - looking never buys anything.
- Buying still asks twice: highlight, Enter ("Buy … for N SGC? Choose it again."), Enter again. Things you own go up
  with one Enter, and a style or yard piece you buy is kept even if you sell the plot.
- **Back** and **Escape** go up one list (yard spot → decorate list → My plot → Land for sale), not all the way out.
- **Leaving a house** (yours or a friend's) puts you back on that plot's doorstep, and leaving a friend's flat puts you
  back in their hallway (fixed 2026-11-20: everyone used to land outside Lumi Heights West). The town page passes the
  way back in the address, `lumi-pet?at=house-<id>&back=plot-l-1-3`, because `G.store` notes are per page and Lumi
  Pet couldn't read the town's.
- Code: `public/lumi/lumi-pet/game.js` (`listRows` decorate/styles/yard-slot, `drawEstatePreview`), the card's markup
  in `src/lumi/views/lumi-pet.js`, its style at the end of `game.css`, drawings in `estate-art.js`.

**Not ported:** StickBob Runner and erinne's casino (LumiBot's casino is used instead), erinne's TV, remote and couch modes, web push
reminders (planned as Discord DMs later), and the live AI storyteller (the tales library tells the stories).

**In the SadGirlComm app** (0.9) the same pages open inside the app, sideways and full screen, signed in through the phone page (commsSignin.js). The app adds `SadGirlCommApp` to its
browser name, and thumbs.js and the dungeons then show the controls even on a phone that claims to have a mouse. The app's "back" presses Escape while a list, a shift or the typing box is open;
a page may define `window.LumiBack()` instead (true: it closed something). The garden and Dungeon Classic turn upright there.

**Lumi-Dungeons sideways** (`body.dw-sideways`, end of dungeon-world/game.css): the same places for the thumbs: A Use, B Menu / back, X Talk, Y Lumi book; a thumb can slide on the D-pad, upright too.
Checked with `node scripts/look/dungeon-thumbs.mjs PICTURES_FOLDER`.

## The admin page: `/lumi` on the web panel

Open the web panel (admins only) and click **Lumi-Town**. Everything there is logged in the **Admin log** with who did it.

- **Treasury**:
  - Shows the Bank, Holdings and LUMI cards, and every account's balance with 24 h / 7 d in and out.
  - Lists emergency draws and owed prizes.
  - Shows red banners when payouts are paused or prizes are owed.
- **Game knobs**: one row per game:
  - on/off, price ×, payout ×, daily cap (0 = no cap)
  - live stats: spends, SGC in/out, **player return %**, house net
  - A badge says **not profitable to play** (players get back < 100%), **printing** (> 200%), or **ok**.
- **Overrides**: an exact SGC price or prize for one item (JSON per game).
- **Scales**: the **play scale** (entries, continues, bets and every prize) and the **item scale** (every shop item,
  and capsule buybacks / move-in refunds). Preview both (items and play rows are grouped), then save; each change is
  logged. Each game row also shows its keys as `native→SGC` with `(play)`, `(item)`, `(prize)` or `(item value)`.
- **Policy**: bank target and ceiling, sweep bands, sweep interval, refill buffer, reserve floor, LUMI dividend rate.
- **Actions**:
  - Sweep now, Pay owed now, and **Pause all payouts** (games keep running; prizes are owed until resumed).
  - **Seed** from Central Bank, and move SGC between Lumi accounts.
  - Rename the themed shops and choose which games feed which shop.

If a game gets farmed, set a daily cap above 0 on its row, or lower its payout ×.

## Turning it on

1. `.env`: `GAME_WEB_ENABLED=true`, `LUMI_WEB_ENABLED=true`, and `LUMI_DISCORD_OAUTH_REDIRECT_URI` (production:
   `https://sadgirlsclub.wtf/lumipet/auth/discord/callback`). Add that same URL to the Discord app's redirect list.
2. For local testing over plain http set `LUMI_SESSION_SECURE=false` (otherwise the login cookie needs https).
3. nginx: proxy `/lumipet/` to the Lumi Games server (plan section 8), with buffering off for `.../stream` URLs.

## Lumi-Town on Discord (`/lumi-pet`)

Plan: `docs/plans/lumi-town-discord.md`. Code: `src/lumi/discord/`. Player docs: `docs/LUMI_USER_COMMANDS.md` §8½.

- **`/lumi-pet`** is a button menu like the Touhou trader's (`discord/command.js` + the screens in `discord/card.js`:
  Home, Feed, Play, Shop, Settings, the buy question; 📣 Show my friends posts a public card). It registers with the
  other global member commands the next time the bot starts (no portal steps). It answers only members of
  `DISCORD_PANEL_GUILD_ID`, the same guild the website login checks.
- **Her picture** is each player's own Lumi (glow or own colour, outfit, eyes): `discord/portrait.js` draws the arcade
  sprite (`public/lumi/arcade/lumi-sprite.js` + `lumi-pet/closet.js`) and turns it into a PNG with `@resvg/resvg-js`
  (a prebuilt dependency; no system libraries). If that ever fails to load, cards fall back to the Lumi icon.
- **Same rules as the website.** Every change goes through `runPetAction` (`src/lumi/pet/actions.js`) with the same
  per-player money lock, so a Discord button and a website click can't overlap. Prices are the website's (tuning on
  the `/lumi` admin page). Buy-and-feed is one transaction: if she won't eat, nothing is charged.
- **No double charges.** Each button press is run once (`lumi-discord:<interaction id>` in `lumi_coin_refs`), and a
  "Buy & feed" question once in total (`lumi-discord:offer:<question id>`), however often ✅ is clicked.
- **Links and picture.** The card's 🏠 Visit Lumi button and thumbnail need the public address:
  `LUMI_PUBLIC_URL=https://sadgirlsclub.wtf/lumipet`. If it's unset, the address is taken from
  `LUMI_DISCORD_OAUTH_REDIRECT_URI`; with neither, the card works without the link and picture.
- **Off switch:** `LUMI_DISCORD_ENABLED=false` (the website is unaffected).
- Checking the card marks a visit for reminders but never pays the website's daily visit reward.

### DM reminders (`src/lumi/discord/reminders.js`)

- Opt-in per player (`/lumi-pet` ▸ ⚙️ Settings, or Lumi Pet's **Settings ▸ Discord DMs from Lumi**). Stored in
  `lumi_discord_prefs`; queued needs in `lumi_remind_events`.
- Every **Reminder Check** (Economy page ▸ Lumi-Town Discord, default 5 min) the bot catches up each opted-in Lumi
  *without* counting a visit and DMs at most once per player per 3 h, never 22:00–07:00 on their clock.
- A player whose DMs are closed is switched off automatically (they can turn it back on). **Pause DM Reminders = true**
  stops all reminders without changing anyone's choice.

### Lumi-Town news (`src/lumi/discord/news.js`)

- Per guild: web panel ▸ Guilds ▸ **Lumi-Town News Channel ID** (the bot needs View Channel, Send Messages and Embed
  Links there). Empty = no news in that guild.
- Economy page ▸ Lumi-Town Discord: **Lumi-Town News** on/off, **Big Win** size (default 2,000 SGC), **Batch Window**
  (default 2 min), **Daily Summary Hour** (Los Angeles, default 9; 24 = off).
- Posts: big single prizes, owed prizes the bank finally paid, showdown winners (2+ racers), and the morning bank
  summary (bank + health, reserve, 24 h in/out, yesterday's top 3). Each item is checked against the database before
  posting, so a rolled-back prize is never announced. Players can hide their name (`/lumi-pet` ▸ ⚙️ Settings).

### The Activity: Lumi Pet inside Discord (`src/lumi/routes/activity.js`), off by default

Turn it on **only after** this build is deployed: it includes `src/commandSync.js`, which keeps Discord's Activity
"Launch" command when the bot refreshes its slash commands.

1. Discord developer portal ▸ the **bot's** application ▸ **Activities ▸ Settings**: *Enable Activities*, and tick the
   platforms under *Supported Platforms*.
2. **Activities ▸ URL Mappings**, in this order (first match wins):
   `/lumipet` → `sadgirlsclub.wtf/lumipet`, then `/` → `sadgirlsclub.wtf/lumipet/activity`.
3. `.env`: `LUMI_ACTIVITY_ENABLED=true`;
   `LUMI_FRAME_ANCESTORS=https://discord.com https://ptb.discord.com https://canary.discord.com https://<APP_ID>.discordsays.com`;
   add `https://<APP_ID>.discordsays.com` to `LUMI_TRUSTED_ORIGINS`. `DISCORD_OAUTH_CLIENT_ID`/`SECRET` must be the
   bot's own application.
4. Restart. In Discord (Developer Mode on), join a voice channel and start it from 🚀.

**In a frame of our own site (SLB-16):** https://comms.sadgirlsclub.wtf/games/ shows the games in the middle of its page.
For that `https://comms.sadgirlsclub.wtf` stands in `LUMI_FRAME_ANCESTORS`. Discord's sign-in refuses to be framed, so
`public/lumi/frame-login.js` opens it in a small window and then loads the game in the frame. The two addresses are
the same site for a browser, so the normal `Lax` cookie works there.

**One sign-in for the phone and the games (SLB-19):** whoever is signed in at https://comms.sadgirlsclub.wtf doesn't sign in
again here. A page that needs a login sends the browser once through `comms.../games/pass`; nginx there asks the members' page
who it is and tells LumiBot, which gives a code that counts once, for a minute, only in that browser (`src/lumi/commsSignin.js`
explains every step). Not signed in there: the ordinary login page, as before. In the frame its first button signs in at the
phone page, so both know; "Only this game" is the old small window. Logging out stays logged out. A sign-in lasts two hours here,
also when the phone page's (one hour) ends earlier. The other way round (Lumi first, then the phone) isn't built.
Settings: `LUMI_COMMS_URL`, `LUMI_COMMS_KEY` (the same key in `/etc/nginx/lumi-key.conf` on site-chan); without them it is off.

Sign-in inside the Activity: Discord's `authorize` code → `POST /lumipet/api/activity/session` → token, `/users/@me`,
the club check → a Lumi session cookie made for iframes (`SameSite=None; Secure; Partitioned`). The SDK is bundled
locally (`npm run build:activity-sdk` → `public/lumi/vendor/discord-embedded-app-sdk.js`, committed).
Known limits: live updates (Lumi Town, parties, showdowns) use Server-Sent Events, which Discord's proxy doesn't
document, so check them first; the Casino's `/games/` tables don't open inside the Activity.

## Lumi-Dungeons on the BBS (the MUD)

Callers of the SadGirlComm Subscriber Forums (Synchronet, on vm-chan) play Lumi-Dungeons together, seen from above
in plain characters: Games > Lumi-Dungeons. The game runs here in the bot; the BBS only shows it (`mods/load/sgc_dungeon.js` in nec-re `fleet/bbs`).

* **Who:** a subscriber whose Discord account is linked on the BBS (You > Discord) and is in the club plays with their
  own Lumi: same level, skills, mods and SGC as on the website. Everybody else, guests too, gets a trial Lumi that is
  saved nowhere and has no purse. Guests can't talk.
* **One world:** everybody meets in the tavern. Everybody at the same place and depth walks the same floor. Creatures
  and opened vaults are shared; chests, keys, little games and satchels are each Lumi's own. Up to 4 Lumis fight together.
  A beaten creature comes back after 5 minutes. A floor nobody stands on is made anew.
* **The map** (`src/lumi/mud/tiles.js`): the arrows walk step by step. A room shows once she has been in it.
  `@` Lumis (you are pink), a capital letter = a creature, `$` finds, `%` a key, `?` a little game, `+` a locked door,
  `>` stairs down, `<` the way home, `#` walls. Finds are picked up by walking on them; Enter uses stairs, the way home,
  keys and lamps. A creature comes nearer (about three steps in four seconds) and the fight starts when it touches her,
  or when she walks into it. Friends join by walking into it too. Crates and lamps are solved with the arrows on the
  map's place. In the tavern the signs do things: SHOP, SKILLS, DOOR. Typing `north` still goes a whole room.
* **Menus** (`src/lumi/mud/menu.js`): everything can be done with the arrows, Enter and Esc. Esc on the map opens the menu
  (Enter does, too, where there's nothing to use); in it the arrows move, Enter chooses, Esc goes one window back. Windows:
  the menu, places, the shop (Left and Right choose how many), mods, who is here (talk to somebody, ignore them), talk, help,
  questions before something costs coins or can't be undone, a fight (Attack and Magic open her moves, and stay open for the next turn; with several creatures it asks
  at whom), locked doors, cups and cards. A fight and a locked door open theirs by themselves and stand beside the map, or
  under it on a phone, so that she stays in sight. "Leave" is in the menu; Esc alone never leaves. Creatures leave somebody
  in a menu alone. The numbers 1 to 9 and a mouse click choose, too, and everything can still be typed (`go 1`, `buy ether 2`).
  A new window is one entry in `WINDOWS` there; it runs the typed commands and never changes a Lumi itself. The BBS needs nothing for it.
* **The Lumi book** (`src/lumi/mud/book.js`, Tab or "Lumi book"): four pages over the map. Skills are drawn as their tree
  (`*` learned, `o` can be learned, `.` needs the one above), Stats as bars; there Right tries a point, Left takes it off
  again, and Enter keeps them. On Moves and Mods, Enter takes something along or puts it away; the number behind a move is its move points. Tab turns the page, or the
  arrows do: Up from the first line leads to the names of the pages, there Left and Right turn. Under the stats stand buttons;
  a stat that is full says so (each level makes room for 3 more points in every stat). Esc
  closes. Learning and handing points back ask first. Creatures leave a reader alone, and it can't be opened in a fight.
  Everything goes through the typed commands (`desk.js`), with the same rules and prices.
* **In words:** a terminal that can't move the cursor, or is smaller than 44 x 22, gets no map. It plays the same world
  room by room, and there a creature attacks at the door. In a fight `attacks` and `magic` list her moves behind numbers,
  `hit` pounces, `hit 2 b` is move 2 at creature B, and `cast ember` goes by name.
* **Turns:** 30 seconds to choose, then she defends.
* **Money and EXP:** the same rules, prices and prizes as on the website, on the same accounts. Coins count once she is
  home, in her satchel (`dungeon, win`, ref `lumi-run:{uid}:mud-{time}`). Who does nothing in a fight gets nothing, and a creature counts as
  at most a little above her own level, so nobody is carried to level 50.
* **Only in one place:** while she is on a BBS trip, the website's dungeon, battles, parties, garden visits and drinks
  say that she's out, and the other way round.
* **Lost lines:** she waits where she is for 2 minutes, her trip waits 2 hours (table `lumi_mud_trips`), also through a
  restart of the bot. After that she goes home by herself, without what she found.
* **One satchel with Lumi City** (Doll, 2026-12-31): what a trip finds lies in the trip until she is home. Then its coins go into the
  satchel she also carries on the streets (not straight into the bank any more), and found street goods into her coat. Her own satchel
  comes along on a trip: if she faints, those coins are lost, too (`dungeon, lost`). Giving up or a lost line costs only what she found.
  The bank is never at risk. With coins in her satchel the menu asks before she sets out. While she is out, the streets of Lumi City
  refuse to trade or bank for her, and the police leave her alone. Dungeon Classic still pays into the bank.
* **ATM and locker in the tavern:** `atm`, `deposit 50` (or `all`), `withdraw 50`; `locker`, `store 3 tea`, `fetch tea`, or walk against
  them. The locker holds 30 street goods (`store.tavern` in `streets.json`). A trial Lumi has neither.
* **Street goods in the dungeons:** in lost pouches, pots, chests, vaults, dens, and as presents. `finds` in `streets.json` says which and how
  many; the dear ones turn up more often further down. Pace: the more a find is worth, the longer until the next, 900 SGC an hour at
  most, as with parcels; a new floor doesn't change that. In between, a pouch holds coins.
* **The little things in the rooms** (`src/lumi/mud/extras.js`): coins `c`, pouches `&`, pots `u`, traps `^` (they pinch, and never
  knock her out), a spring `f` (mends, once), and `!` = somebody with a choice: a lost Lumi, a travelling rabbit, a ghost with two dice,
  a very old cat with riddles, a shrine, an odd chest (it may be a mimic). Everybody sees the same and has their own. In words: `search`.
  Nothing lies on the straight ways, and nothing solid right before a room's big thing. A new kind is one entry in `KINDS` and one in
  `DOES` or `OFFERS`, plus its picture in `paint.js`.
* **Events:** every 70 to 130 seconds on a floor where somebody walks: a golden moth to catch (45 seconds), something falls from the
  ceiling, a visitor (two minutes), or a warm breeze that mends a little. One entry each in `EVENTS`.

**Switching it on:** put the same random key (32 letters or more) into `BBS_DOOR_KEY` here and into
`ctrl/sgc-lumibot.ini` on the BBS, and restart the bot. The BBS casino uses the same key. No key, no door: the
addresses answer 404. **Switching it off:** take the key away, or rename the BBS's file (its menu line disappears).
Whoever has the key can play for anybody, so it belongs only in those two places.

**Trying it without the bot:** `node tests/lumi/mud_try_server.mjs` (throwaway database) with nec-re
`fleet/bbs/test_dungeon.py`. Tests: `tests/lumi/mud_world.test.mjs` (the game) and `mud_door.test.mjs` (the door).

## Lumi Dungeons in the browser (the BBS's world, with real graphics)

`/lumipet/lumi-dungeons` shows the MUD's world in a browser: the same tavern, floors, fights and people as on the BBS, at
the same moment. A caller of the BBS sees `&` where the browser shows a Lumi in her outfit. It is the main Lumi Dungeons: the
tavern in Lumi City leads here. `LUMI_DUNGEON_WEB=0` when the bot starts switches it off, and the address then leads to
Dungeon Classic. **Dungeon Classic** (`/lumipet/dungeon-classic`) is the first one, unchanged: trips by yourself, parties of
three, the arena. Same Lumi, same skills and coins; she is in one of the two at a time. The links are in the tavern, top right.

* **Who decides:** still only `src/lumi/mud/`. The page sends what the BBS sends (`walk e`, `use`, `esc`, a number) and
  draws the answer. No rule, price or find is in the page.
* **What comes** (`src/lumi/mud/scene.js`): `floor` = the ground she has seen (sent when it changes), `scene` = everything
  that moves: people with their looks, things, the creature, the fight, the open window, the book, the puzzle. Rooms she
  hasn't seen aren't sent, and Discord ids never are.
* **The door** (`src/lumi/routes/mud.js`): `POST /lumipet/api/mud/web/door` gives a logged-in club member a ticket, `GET
  .../web/stream?ticket=` opens the stream, `POST .../web/send` (header `X-Mud-Ticket`) types. A ticket works only for
  whoever got it. One Lumi is in one place: coming in here ends her line on the BBS, and the other way round.
* **The picture** (`public/lumi/dungeon-world/paint.js`): one canvas, seen from above, with Lumi-Town's own art: the
  tavern's bar, hearth, tables and lanterns (`tavern-art.js`, `parts`), each place's backdrop as its walls, chests, keys,
  stairs, doors, puzzles and the little map (`dungeon-art.js`), creatures (`enemies.js`), everybody's Lumi (`lumi-sprite.js`).
  A new piece of art goes into `THINGS` (dungeon) or `FURNITURE` (tavern): its drawing, the part to cut out, its size.
* **Playing** (`game.js`): arrows or WASD walk (hold to keep going), a click on the floor walks there. Enter talks; in a
  menu, fight or puzzle it chooses. Space or E uses what is there (stairs, the way home). Tab or Esc is the menu, Esc also
  back. B is the Lumi book, 1-9 choose. Phones get a pad. A line that drops comes back by itself.
* **Still plain:** the Lumi book is the BBS's page in colour, and the memory cards are chosen from a list. No sound yet.

**Trying it:** `node tests/lumi/dungeon_world_try.mjs`, then open http://127.0.0.1:8480/try/login. A throwaway database in
memory, this PC only, with two made-up friends. `/try/login?n=5&name=Anna` in another browser is another player.
Tests: `tests/lumi/dungeon_world.test.mjs`.

## Sad Girl Streets in Lumi City

The streets of Lumi City are a trading game (Doll, 2026-12-31, SLB-17). Everything is in SadGirlCoins.

* **The debt.** Everyone owes Tewi 2,000 SGC from a bad deal. There is no deadline and no interest, and nobody's balance is
  touched for it. She takes coins from anywhere (jobs, minigames, the dungeon, voice chat) at her spot Downtown, and keeps a
  quarter of every street profit until the debt is gone.
* **Satchel and bank** (Doll, 2026-12-31: "only the money on your lumi is at risk in police encounters"; like the satchel in the
  dungeons). On the street she pays from her satchel (goods, bribes, Tewi, coats, trains) and is paid into it. The rest is the player's
  ordinary SadGirlCoin balance, the bank, which the police can never touch. **ATMs** (`atm` spots: three in Lumi City, one in every other
  city) move coins between the two, free. Losing a fight, or giving an officer no answer, empties the satchel; vanishing in a chase
  costs a third; winning, running or dropping the goods costs none of it. Houses are paid from the bank and job wages go to it. The carried coins lie in one
  account, `__LUMI_SATCHELS__`; whose they are stands in `lumi_streets.state.satchel`, and the two always add up (ledger:
  `lumi_streets_withdraw`, `_deposit`, `_fine`). Share lost: `police.loss_coins` and `police.gone_costs` in `streets.json`.
* **The safe** in the bedroom of the apartment holds the first goods: 8 Sad Girl Tea and 4 Fairy Fizz. It holds 60.
* **Houses are storage** (Doll, 2026-12-31: "that's the incentive to buying more houses"). Anyone may own as many plots as they like, in
  all six cities, and **every house has a safe of its own for 250**. It opens in the house's doorway (where
  the police can't see her) and in its bedroom, and what lies
  in it stays in that house. There are no separate drophouses. A house can't be listed or sold while its safe has something in it, and a
  listed house takes nothing in. All of a player's houses share one furnished inside; each has its own style and yard.
* **Customers** (`src/lumi/city/customers.js`) are the Lumis who buy: eight in Lumi City, five in each other city, the same for
  everybody. *Twitchy* ones (shaking, `!!` on the BBS) want Pixie Dust, Phoenix Ash, juice and fizz; *sleepy* ones (nodding off,
  `zz`) want shrooms, brew, kush and tea. The bubble over her head shows her favourite, which she pays best for (35 to 60% over the
  city's price; other goods of her mood 10 to 25%). She has 150 to 600 SGC, leaves after 2.5 to 4.5 minutes, and is done once 85% is
  spent. Who first comes, first sells. Her price follows the city's hour and the news, but not what players buy up, so nobody can
  push a price and cash in on it. Numbers: `customers` in `src/lumi/data/streets.json`.
* **The hat Lumis** (dealers: one Downtown, one in each town) only sell, and only in bulk: `bulk` (10) or more at a time. All players share the prices: buying makes a good dearer for
  everybody, selling makes it cheaper, and it settles again. The news can move a price a lot. Not everything is traded all the time.
* **The police** stroll as slowly as the townsfolk (`police.stroll`: turns per tile) and only hurry after a Lumi who carries goods. Even then they are slower than she is; any door shakes them off. Whoever is
  caught is in a **real fight, with her own Lumi's skills**: her moves (Attack and Magic), MP, mods, glow, stats and fight items against one officer of her
  level. 15 goods or more bring a tougher officer, 40 or more a serious one, and each city's police has its own element, so the right move
  counts (`police.ranks` and `police.squads` in `streets.json`). A win keeps the goods and gives EXP (no coins); a loss costs half of them.
  Bruises stay, as after any fight. Every turn she can also run (a quick Lumi gets away more easily; a failed try costs the turn), bribe,
  or drop it all. No answer in 45 seconds, or closing the page in a chase, costs a third.
* **Jobs:** the board Downtown gives out parcels for somebody's door. They pay by the length of the walk, as many
  a day as she likes. The next parcel is ready 4 seconds later for every SGC the last one pays (counted from taking it), so running
  parcels nonstop makes about 900 SGC an hour in every city (Doll, 2026-12-31: "800-1k"; `job.hour` in `streets.json`).

**Where the coins come from.** Nothing is minted. Purchases go to Lumi-Town, sales are paid by Lumi-Town Bank. A pile of goods
remembers what it cost: a sale gives that back, and only the rest is profit. There is no daily
limit on profit (Doll, 2026-12-31). When the bank would fall below 50,000, **Momiji Casino** pays for the sale or the wage (the mob
finances the street trade), as long as it keeps 250,000 itself: ledger `lumi_streets_bailout`. After that the Shadow Broker pays.

### The Shadow Broker

An account nobody sees (`__SHADOW_BROKER__`, `src/shadowBroker.js`; Doll, 2026-12-31). It opened once with 9,000,000 new SGC and
feeds the bot's own businesses: every 30 seconds whoever is below its low line is filled up, and a prize, wage, street sale or casino win
that an account can't pay is covered at once. Ledger type `shadow_broker`. The lines (`LINES` at the top of the file):

| Account | Fed below | Filled to |
|---|---|---|
| Lumi-Town Bank | 50,000 | 100,000 |
| Momiji Casino | 250,000 | 500,000 |
| Central Bank, Lumi Holdings | 25,000 | 50,000 |
| Touhou Management | 2,000 | 6,000 |
| Tay's Tobacco, Doll Street | 1,000 | 5,000 |
| SadGirlComm | 500 | 1,000 |
| Each server's Big Business | 500 | 2,500 |
| Lumi-Town's shops | empty | 100 |

Not fed: people, App Treasuries (whoever runs the app could pay them out again and again), the closed old Big Business account and
test accounts. It isn't taxed. Below 1,000,000 it writes a warning into the bot's log; to give it more, use the account page of the web panel.

| What | Where |
|---|---|
| Every number (prices, limits, police, jobs) | `src/lumi/data/streets.json` |
| Where dealers, Tewi, the board and the stations stand | `spots` in `src/lumi/data/city.json` (`at` = the tile she stands on, in that chunk) |
| The rules / the officers / the fight with one | `src/lumi/city/streets.js` / `police.js` / `arrest.js` |
| The menus and drawings | `public/lumi/lumi-pet/street-ui.js` |
| Tables | `lumi_streets` (one row a person), `lumi_streets_market` (how far trades moved each price, and the seed) |
| Switch it off | game `streets` (and `jobs`) on the Lumi admin page: buying, coats and paying stop (plots belong to the game `city`) |

**Trying it:** the same test server as below in Lumi-Dungeons' section, then `/lumipet/lumi-town?at=garden`.
`/try/street?n=1&bag=tea:20&debt=50` sets goods and debt, `/try/cop?n=1&dx=-5` puts an officer five tiles away.
Tests: `tests/lumi/city_streets.test.mjs`.

### Lumi City on the BBS

The same city in plain characters, for callers with a linked Discord account (`src/lumi/mud/city.js`). It is one more way to look and walk:
rules, prices, limits, police and people are the website's, and both see each other. Its menus come from the page's own `street-ui.js`,
so a new row there appears on the BBS by itself. Buildings show their name and `[]` for the door; `$$` hat Lumi, `!!` and `zz` customers, `At` ATM, `Tw` Tewi, `??` job board,
`==` train, `P` police, a plot nobody has says `for sale`, `@` Lumis (your own is pink). Arrows walk, Enter uses what is near, Esc opens the menu, Tab lists places to walk to.
A step takes as long as on the website however fast the keys come, or a held key would outrun the police. Shifts at work are only on the website.

* The door is the dungeon's: `POST /api/mud/door` with `game: "city"` (403 without a linked account). The answer names the game, so the
  BBS knows whether this LumiBot has a city; before that it opens its old Sad Girl Streets.
* The tavern has two doors side by side at the bottom, on the BBS (DOOR, CITY) and on the website: ADVENTURE to the dungeons, and
  BACK TO CITY out to the street. The city's
  tavern leads back in.
* **Old BBS money:** what somebody still had in the old game is paid once, $1,000 = 1 SGC after their old debt, out of Lumi-Town Bank
  (`src/bbs/streets.js`): no new coins. The BBS side is `sgc_lumicity.js` (nec-re, `fleet/bbs`).
* Tests: `tests/lumi/mud_city.test.mjs`; with a real terminal: `fleet/bbs/test_lumicity.py` against `tests/lumi/mud_try_server.mjs`.

### The six cities

Lumi City, Bamboo Bottoms, Scarlet Heights, Kappa Docks, Magic Forest and Old Hell Alley. Every city has a station, a job board,
dealers, a street of houses and two officers; Tewi has a desk in Lumi City, Bamboo Bottoms and Old Hell Alley. A train costs 10 SGC
(without coins she hops over the gate, so nobody gets stuck). Some goods cost 35% less in one city and 50% more in another:
that is what the trains are for. Which city she is in is kept on the server (`lumi_streets`), so she wakes up where she stopped.
Apartments, Lumi Realty, the Arcade and the dungeon are in Lumi City only. In the other five, a building's door hides her from the police.

**Plots.** Each of the five has one block of eight plots at its right-hand end, built from Lumi City's own block (`template` in
`city.json`), and a new block grows when the last plot is sold. The first block costs (main street: a fifth more; every block further out 12% less):
Magic Forest 2,500, Bamboo Bottoms 3,000, Kappa Docks 3,500, Old Hell Alley 4,000, Scarlet Heights 4,500, Lumi City 5,000. Numbers and
lane names: `land` in `cities.json`. A plot's id starts with its town's first letter (`b-1-2`), so no two towns with land may share one.
The tables `lumi_plots` and `lumi_city_towns` were rebuilt once for this (`widenPlots` in `src/lumi/schema.js`, by itself at the first start).

* `src/lumi/data/cities.json`: the five maps (17 rows of letters each), colours (`look`), gossip (`talk`), `cheap` and `dear` goods,
  officers, spots and buildings. A building's `build` is `hut`, `shed`, `tower` or `manor`.
* `src/lumi/city/cities.js` checks them at start: every door and spot must be reachable from the station, or the bot says what is wrong.
* `GET /api/lumi-pet/cities` gives the page the five maps; `city-map.js` and `city-art.js` build and draw all six.
* All work (parcels and shifts) is paid by `streets.wage()`: no daily limit (Doll, 2026-12-31). The game `jobs` on the admin page can set one, for all work together.

### Work and a career

The legal way to pay Tewi back (Doll, 2026-12-31, SLB-18). A workplace is a spot of kind `work`. Every city has one company, a
small tower on its main street: **Lumi Holdings** (Lumi City), **Lunar Pharma** (Bamboo Bottoms), **Scarlet Estates**, **Kappa
Industries**, **Mushroom & Moon Magic Works** and **Hellfire Energy**. Lumi City also has the **Moonbeam Coffee** cart. A shift is a minigame:

| Job | Where | The game | Teaches | Pay, bad to perfect, before the raise |
|---|---|---|---|---|
| Janitor | every company | Mop every tile of three floors without stepping on a wet one | Hustle | 30 to 60 |
| Barista | Moonbeam Coffee | Remember five orders, and stop each pour at the line | Charm | 32 to 65 |
| Switchboard operator | every company, from Mail room up | Plug fourteen callers into the line they need | Smarts, some Charm | 45 to 90 |
| Bookkeeper | every company, from Accountant up | Find the line that was added up wrong on six receipts | Smarts | 49 to 100 |

* **4 shifts a day.** A shift counts when she clocks in. Under 40% of the points pays nothing. She
  can't clock in with goods in her coat.
* **The ladder:** Visitor, Mail room (pay × 1.2), Receptionist (× 1.5), Accountant (× 2), Manager (× 2.5), Vice President (× 3).
  Each company has its own: rank and shifts count there only, but Smarts, Charm and Hustle come along. Each step needs shifts and
  stats, and is asked for at the company's door. When an officer has found goods on her, the next step waits for 3 days.
* **One CEO per city** (Doll). A Vice President takes an empty chair, or a taken one with more ★ from that company in the last 7 days
  than its CEO has. A new CEO is safe for 24 hours; an arrested one can be replaced at once. Nobody holds two chairs, and a CEO can step
  down. Shifts there pay × 3.5, and there is a salary once a day, after a good shift there: 300 SGC and a tenth of what everybody else
  earned in that company the day before.
* **Nobody can claim a score.** The server gives the shift a seed, the page sends what was pressed, and the server plays it again
  with the same rules file. A shift that is impossible, faster than time or far too late isn't paid.
* Keys, a TV remote and a gamepad: arrows and Enter; ⏮ ⏭ (`[` `]`) pick another caller, or skip a floor. Mouse and touch: press things.

| What | Where |
|---|---|
| Every number (pay, shifts, what a rank needs) | `src/lumi/data/career.json` |
| The rules / the route | `src/lumi/city/career.js` / `src/lumi/routes/career.js` (`/api/lumi-pet/career`) |
| The minigames: rules, screens, styles | `job-rules.js`, `job-play.js`, `job-play.css` in `public/lumi/lumi-pet/` |
| Menus and drawings | `public/lumi/lumi-pet/career-ui.js` |
| Tables | `lumi_career` (one row a person), `lumi_career_days` (stars and wages in each company each day), `lumi_ceos` (the six chairs) |
| Ledger | `lumi_jobs_shift`, `lumi_jobs_salary` |
| Switch it off | game `jobs` on the Lumi admin page |

**A new workplace:** a spot in `city.json` or `cities.json` with `"kind": "work", "place": "<name>"` (a company's place is `holdings`, with a `sign` and a `neon` colour), and a job with that `place` in
`career.json`. A new minigame also needs its rules in `job-rules.js` and its screen in `job-play.js`.
**Trying it:** `/try/work?n=1&city=docks&hustle=4&shifts=3&rank=0&today=0&stars=9` sets stats, and rank, shifts and stars in one city.
Tests: `tests/lumi/city_career.test.mjs`. Still to come: more jobs.

## Where the money goes

```
player --buys--> a themed shop account --15-min sweep--> Lumi-Town Bank --prizes--> player
                                                     bank above its ceiling --> Lumi Holdings Inc. (the reserve)
                         bank short of a prize? --> emergency draw: shops (richest first), then Holdings above its floor
```

| Account | Name | Takes money from |
|---|---|---|
| `__LUMI_TOWN_BANK__` | Lumi-Town Bank | pays every prize, reward and refund |
| `__LUMI_HOLDINGS__` | Lumi Holdings Inc. | the reserve; the LUMI stock's treasury |
| `__LUMI_SNACKS__` | Lumi's Snack Stand | pet snacks and toys |
| `__LUMI_BOUTIQUE__` | Lumi's Boutique | decor, wear, house things |
| `__LUMI_CAPSULES__` | Moon Capsule Co. | capsules and moon capsules |
| `__LUMI_OUTFITTERS__` | Dungeon Outfitters | dungeon/battle shop |
| `__LUMI_NURSERY__` | Starpowder Nursery | garden plots and seeds |
| `__LUMI_ARCADE__` | Lumi Arcade | minigame entries, continues, showdown bets |
| `__LUMI_REALTY__` | Lumi City Realty | plots, house styles, yard pieces, estate capsules |

These are system accounts: hidden from the leaderboard, never win the weekly lottery, never taxed.
Nothing is ever minted: the only new money is the one-time seed from Central Bank and LUMI share purchases.

**The sweep** (every `lumi.treasury.sweepIntervalMs`, default 15 min): bank health = bank / target
(`lumi.treasury.bankTarget`, 100,000). Each shop gives the bank: under 25% health 100%, 25-50% 75%,
50-100% 50%, 100-150% 25%, 150%+ 10% (`lumi.treasury.bands`). Above the ceiling (`bankCeiling`, 200,000) the
bank overflows into Lumi Holdings. Then owed prizes are paid, oldest first.

**Owed prizes**: when the whole pool can't pay a prize (or payouts are paused), the prize is saved in `lumi_owed`
and paid automatically by a later sweep. LUMI dividends wait while anything is owed.

**Lumi Holdings / LUMI**: always listed on Doll Street. Buying LUMI adds to the reserve (minus Doll Street's 5%).
Sells and dividends never take the reserve under `lumi.treasury.reserveFloor` (50,000); a sale that would is
refused ("LUMI is illiquid right now"). Dividends: `lumi.treasury.lumiDividendRate` (2%) of the reserve above the
floor, weekly.

## Prices and prizes

Game code uses erinne's own numbers; Lumi-Town scales them with **two scales**:

| Scale | Setting (default) | Prices it sets | Payouts it sets |
|---|---|---|---|
| **Play scale** | `lumi.scale` (0.2) | a go at a game: the tuning keys `entry`, `continue`, `bet` | every prize: `win`, `betwin`, `press`, `token`, `visit`, `housewarm` ... |
| **Item scale** | `lumi.itemScale` (1) | every other price key: pet snacks, toys, decor, wear, both capsules, city plots, styles, yard pieces, the Keepsake Capsule, battle respec, potions, heals, stat resets, mods, kit, garden plots and seeds | `buyback` and `movein` (they give an item's value back) |

price = max(1, round(erinne price x bucket scale x the game's price multiplier)), prize = floor(erinne prize x
bucket scale x the game's payout multiplier). The bucket comes from the tuning **key** the game passes (an item's
own id for shop items), so the page's `LumiPrice` / `LumiPayout` pick the same scale as the server. Free things
stay free; an exact per-item override on `/lumi` still beats the formula. Lumi City's office sale is already exact
SGC and is not scaled at all.

Why two (Doll, 2026-11-19): players already earn 15 SGC an hour in voice chat, so **items keep erinne's prices**;
play costs and prizes stay scaled together so the minigames stay profitable to play.

Examples at the defaults:

| Thing | erinne price | SGC |
|---|---|---|
| a cookie (snack) | 8 | 8 |
| Star Capsule / Moon Capsule | 150 / 300 | 150 / 300 |
| a battle potion | 20 | 20 |
| a Lumi City plot (LefTown block 1, lot 1) | 6,000 | 6,000 |
| arcade entry / Lumi-Soft first continue | 25 / 50 | 5 / 10 |
| daily visit prize | 25 | 5 |

Each game also has an on/off switch and a daily prize cap per player, which is **0 = uncapped by default**; an
admin sets a cap above 0 on `/lumi` for a game that gets farmed. Pages show prices with the same formula, so
shown = charged.

Global knobs are on the web panel's **Economy** settings page under **Lumi Games**: `lumi.scale` (Play scale),
`lumi.itemScale` (Item scale),
`lumi.treasury.*` (target, ceiling, bands JSON, sweep interval, refill buffer, reserve floor, LUMI dividend rate,
pause all payouts `true`/`false`) and the seed split. Per-game knobs (`setting.lumi.game.<game>.*`) and the
treasury dashboard are on the `/lumi` admin page (above).

## Seeding (once)

The plan's seed is 250,000 SGC from Central Bank: 100,000 to the bank, 150,000 to Holdings (split in the
`lumi.seed.*` settings). The `/lumi` admin page's **Seed** button calls `treasury.seed(total, toBank, toHoldings)`,
which checks Central Bank's balance first, logs who did it, and refuses to run a second time. Until someone
presses it, the games simply owe their prizes (nothing is lost) and shops still collect, so **seed right after the
first deploy**.

## Ledger types (transactions.type)

`lumi_<game>_<kind>` for every spend and prize (e.g. `lumi_pet_snacks`, `lumi_prism_win`), `lumi_<game>_refund`,
`lumi_sweep`, `lumi_overflow`, `lumi_owed_paid`, `lumi_emergency_draw`, `lumi_seed`, `lumi_admin_move`,
`lumi_share_buy`, `lumi_share_sell`, `lumi_dividend`.

## The BBS's door to the casino (`src/bbs`)

- `door.js`: `POST /games/bbs/<area>` with `Authorization: Bearer <BBS_DOOR_KEY>`. No key set, or a wrong one: 404. New areas go into `AREAS`.
- `casino.js`: what the BBS may ask (`lobby`, `look`, `act`) and what it hears back. It names a person, a table and a move, never a payout; bets and payouts stay in the workers and go through `placeCasinoBet` / `payCasinoPayout`.
- The tables live in the same workers as the website's, so both play together. The workers' `state` commands only read, and never give away Discord ids, hidden cards or the dealer's second card.
- `sweep()` frees the seats of callers who weren't heard from for 25 seconds.
- Tests: `node --test tests/lumi/bbs_casino.test.mjs`. A pretend casino to try the BBS against, with no real coins: `BBS_DOOR_KEY=<32 or more> node tests/lumi/bbs_casino_server.mjs PORT [person coins ...]`.

## A new name at SadGirlComm (SRE-64)

A member can change their username and mail address on the members' page (comms.sadgirlsclub.wtf) for 500 SGC. The BBS does the
renaming and asks here for the coins: `POST /games/bbs/name`, `src/bbs/name.js` (`look`, `pay`, `back`; the price is `PRICE` there).
The coins go to SadGirlComm's account, ledger type `comm_name`. The same order pays once, and comes back once when the renaming
failed. Tests: `tests/lumi/bbs_name.test.mjs`; by hand: `tests/lumi/bbs_name_server.mjs`.

## Money on the BBS

The menu "Money" of the SadGirlComm Subscriber Forums: LumiStocks and the bank for callers. `src/bbs/money.js`, behind the same door and key as the casino (`src/bbs/door.js`, `BBS_DOOR_KEY`).

- Buying, selling, sending and raffle tickets go through `buyShares`, `sellShares`, `transferCoins` and `buyYearlyRaffleTicket`: the same fees, the same 24-hour sell lock, the same limits as in Discord.
- Everything that only looks reads the tables itself. `getAllStocks()` and its friends call `syncStockUniverse()`, which reprices the whole market, and a BBS screen asks every 15 seconds.
- A deal names the price the person saw. If it got more than 5% worse, everything is rolled back.
- A deal has an order number and counts once. The answers are kept for 20 minutes, in memory.
- Tests: `node --test tests/lumi/bbs_money.test.mjs`. `tests/lumi/bbs_money_server.mjs` is a pretend bank for trying the BBS.
