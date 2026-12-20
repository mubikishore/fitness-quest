# Mubi's Fitness Quest 🎬

A playful daily fitness tracker that is **completely yours**: plain files, no accounts,
no tracking, no paid services, nothing phoning home. It works on GitHub Pages,
Cloudflare Pages, or just by opening `index.html` in a browser.

## What's inside

- **The 15-minute routine** — mobility, a 2-round bodyweight strength circuit, and a
  cool-down. No equipment. Correct exercise names, hold times/reps, and short form cues.
  Stop if you feel sharp pain; this is general wellness, not medical advice.
- **Guided mode** — steps through each exercise with a countdown timer, pause / skip /
  back, and a beep + vibration when it's time to move on.
- **Game layer** — earn XP for exercises, quests, and logging food. Level up from
  🌱 Extra to 🐉 Final Boss of Fitness (via Cinematographer, Editor, Director…).
  Daily quests, a streak flame, and unlockable badges (first workout, 7-day streak,
  100 push-ups, and more). Confetti included, obviously.
- **Food log** — 35+ common Indian foods with approximate calories per typical serving,
  quantity multiplier, custom foods, a daily goal (default 2000 kcal, editable), and
  remaining calories. Values are estimates — good for awareness, not exact science.
- **Weight log** — optional, with a simple trend.
- **History** — week view plus a 5-week grid. Tap any past day to backfill it.

## Where your data lives

Everything — workouts, food, weight, XP, levels, badges, streaks — is stored in your
browser's **localStorage** on the device you use it on. Nothing is uploaded anywhere.

That also means: if you clear browser data, use a different browser, or switch phones,
the data does **not** follow you automatically. So back up now and then:

## Backup & restore

- **Export backup** (bottom of the page) downloads one JSON file with everything,
  including XP, level, and badges. Keep it in your files/Drive/email to yourself.
- **Import backup** reads that file back and restores everything exactly.
  Importing replaces whatever is currently in the browser, so export first if unsure.

Tip: use it mainly on one device (your phone), and export a backup every week or two.

## Editing the routine or foods

Open `index.html` in any text editor and look near the top of the `<script>` section:

- `ROUTINE` — the exercises. Each has a name, `meta` (hold time/reps shown),
  `secs` (guided-mode timer seconds), and a `cue`. Add/remove/edit freely.
  Keep each `id` unique — check-offs and XP are tied to it.
- `FOODS` — `[name, kcal]` pairs for the food dropdown. Add your regulars.
- `LEVELS`, `BADGES`, `QUESTS` — the game rules, if you want to tune them.

No build step: save the file, refresh the page, done.

## Putting it online (free, yours)

**Cloudflare Pages:** create a GitHub repo with these files, then in Cloudflare
dashboard → Workers & Pages → Create → Pages → connect the repo. No build command,
output directory `/`. You get a `*.pages.dev` address (or attach your own domain).

**GitHub Pages:** repo → Settings → Pages → deploy from branch `main`, folder `/ (root)`.

Either way it stays free and keeps working without Muse or anyone else.
