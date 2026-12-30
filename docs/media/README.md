# Herdwise identity

The mascot is a red kelpie — a herding dog — wearing a yellow headset: it listens to you and works
the herd. Pine `#14342E` · wool `#F3EFE4` · ink `#0D182B` · red `#D9602B` · tan `#FCCB8A` · headset
`#FFD21F`. Type: IBM Plex Sans SemiBold.

| File | Use |
| --- | --- |
| `herdwise-mascot.svg` | The mascot, whole: traced from the chosen drawing, eyes redrawn by hand. Heads the README. |
| `../../web/public/favicon.svg` | The logo: the kelpie's head, flat shapes, on its rounded tile. Browser tab and in-app mark. |
| `herdwise-wordmark.svg` | Logo + "Herdwise" (outlined text, follows light/dark). |
| `herdwise-icon-maskable.svg` | Full-bleed source of the install icons (head inside the maskable safe zone). |
| `icon-corgi.svg` · `icon-beauceron.svg` · `icon-bobtail.svg` · `icon-bouvier.svg` | The other dogs an operator can pick for a machine's installed app: head only, flat shapes, full-bleed, inside the maskable safe zone. |
| `icon-<dog>-mono.svg` | The five dogs in one tint (kelpie included): solid silhouette on transparent, details cut out. |
| `../../web/public/kelpie-gallop.png` · `kelpie-gallop-small.png` | The loading gallop: six square frames in a strip (192 px, and 72 px redrawn bolder for the nav badge). |
| `social-preview.png` | 1280×640 GitHub social preview — uploaded by hand in the repository settings. |
| `demo.mp4` · `demo.webp` | The README demo: 29 s film with music, and its silent animated copy GitHub shows inline. |
| `demo-1-orchestrator.png` … `demo-7-multi-machine.png` | One still per feature, taken from the film. |
| `demo-src/` | Source of the film and of the playable demo's fixtures — its own `package.json`, outside the app's build and tests. |

Regenerate the rasters in `web/public/` after editing a source (`rsvg-convert`, ImageMagick):

```sh
M=docs/media/herdwise-icon-maskable.svg; P=web/public
rsvg-convert -w 512 $M | magick - -alpha off PNG24:$P/web-app-manifest-512x512.png
rsvg-convert -w 192 $M | magick - -alpha off PNG24:$P/web-app-manifest-192x192.png
sed 's/scale(0.042)/scale(0.056)/' $M | rsvg-convert -w 180 | magick - -alpha off PNG24:$P/apple-touch-icon.png
rsvg-convert -w 96 $P/favicon.svg -o $P/favicon-96x96.png
for s in 16 32 48; do rsvg-convert -w $s $P/favicon.svg -o /tmp/f$s.png; done
magick /tmp/f16.png /tmp/f32.png /tmp/f48.png $P/favicon.ico
```

The kelpie's files sit at the root of `web/public/`; every other dog has the same file names under
`web/public/icons/<dog>/` — `bridge/machine-name.ts` only swaps the folder. The tab and iOS icons crop
closer (a smaller `viewBox`), and the tab's gets the rounded tile:

```sh
mono() { rsvg-convert -w 512 docs/media/icon-$1-mono.svg | magick - -strip -colorspace Gray -define png:color-type=4 $2/icon-monochrome-512x512.png; }
mono kelpie web/public
for d in corgi beauceron bobtail bouvier; do
  M=docs/media/icon-$d.svg; P=web/public/icons/$d; mkdir -p $P
  rsvg-convert -w 512 $M | magick - -alpha off PNG24:$P/web-app-manifest-512x512.png
  rsvg-convert -w 192 $M | magick - -alpha off PNG24:$P/web-app-manifest-192x192.png
  sed 's/viewBox="0 0 512 512"/viewBox="56 56 400 400"/' $M | rsvg-convert -w 180 | magick - -alpha off PNG24:$P/apple-touch-icon.png
  sed 's/viewBox="0 0 512 512"/viewBox="56 56 400 400"/; s/<rect width="512" height="512"/<rect x="56" y="56" width="400" height="400" rx="88"/' $M > $P/favicon.svg
  rsvg-convert -w 96 $P/favicon.svg -o $P/favicon-96x96.png
  for s in 16 32 48; do rsvg-convert -w $s $P/favicon.svg -o /tmp/f$s.png; done
  magick /tmp/f16.png /tmp/f32.png /tmp/f48.png $P/favicon.ico
  mono $d $P
done
```

At 48 px in a single tint the five must stay distinct: some Android launchers tint the colour icon
themselves, so keep the head and its background far apart in lightness, and the outlines unlike each other.

## The demo film

The film shows the real interface on an invented project, never a real board. `demo-src/` holds the
three steps; it needs Chrome, `ffmpeg`, and a **throwaway** bridge — its own state directory, an empty
git repository, and no herdr socket:

```sh
D=$(mktemp -d); git init -q -b main $D/git/tidewatch && git -C $D/git/tidewatch commit -q --allow-empty -m init
env HOME=$D HERDWISE_STATE_DIR=$D/state HERDR_SOCKET_PATH=$D/none.sock HERDWISE_HC_SOCKET=$D/nohc.sock \
  HERDWISE_PORT=8799 HERDWISE_SKIP_SERVE=1 bun run bridge/index.ts &   # after `bun run build`
cd docs/media/demo-src && bun install
REPO=$D/git/tidewatch node seed.mjs   # the invented project: roadmap, phases, lots, cards
node capture.mjs                      # the real UI, shot by shot, into shots/
node render.mjs                       # montage.html frame by frame → ../demo.mp4, ../demo.webp, the stills
node record.mjs                       # the playable demo's fixtures → web/src/demo/fixtures.json
```

`record.mjs` drives the same UI and keeps every `/api` answer it reads, as the playable demo's
fixtures (`web/src/demo/`, built by `web/vite.demo.config.ts`, published by `.github/workflows/pages.yml`).

`mocks.mjs` supplies only what a bridge without a herd cannot know: live agents, the orchestrator's
conversation, a GPT Live call (the call screen is real, its transport is faked) and the paired
machines. `montage.html` opens in a browser as a preview. `music.mp3` was generated with ElevenLabs Music.
