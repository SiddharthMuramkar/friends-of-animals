# Drawings still to make

Seven pieces have a place on the site and no drawing yet. Each shows by itself once `pnpm art:build`
has registered it. This file holds their prompts, word for word as they are sent
(`scripts/site-art/generate.ts` reads them from here), what each must be judged on, and how to make
one. The house style, the gates and the rubric are in `src/assets/site-art/README.md`.

## How to make one

`PATH` needs `ffmpeg`. `AI_GATEWAY_API_KEY` goes in `.env.local`. The gateway sells video only to an
account with at least $10 of credit.

```sh
pnpm art:generate                                       # the pieces, their steps, what is spent
pnpm art:generate living-cat-lick lick                  # shows the prompt and the price; calls nothing
pnpm art:generate living-cat-lick lick --cap 20 --spend # makes one try, for money
```

1. **Test the gateway first**, with the cheapest call that sends a picture:
   `pnpm art:generate living-cat-lick lick --quality low --cap 1 --spend`. If the answer isn't
   recognisably today's cat, the gateway doesn't pass reference pictures on. Stop, and use the
   ElevenLabs way below.
2. Make each step in order. Every run is one try and keeps the earlier ones
   (`.art-staging/<id>/<step>-<n>`). A later step starts from the latest try; `--use lick=2` names
   another.
3. **If the video call refuses the pictures** ("requires image URLs"), they need a public address.
   Ask the owner before putting them anywhere. Then pass `--url site:living-cat=https://...` and
   `--url lick=https://...`. The files are the chosen tries, and what
   `pnpm art:generate living-cat-lick references` writes.
4. Choose a video's frames by eye:
   `pnpm exec tsx scripts/site-art/frames.ts .art-staging/<id>/motion-1.mp4 sheet.png --every 2`.
5. `pnpm art:generate <id> manifest --judges 3 --mean 4.5 --gates-passed --pick 0,14,...`, then
   `pnpm art:build <id>` and `preview.ts`. Judge the built strip, not the raw video. `--mean` is the
   judges' real score.

The cap is for everything `.art-staging/spend.json` has recorded. The most a call can cost is set
aside before it is made, and stays counted if the call fails. One try of every step sets aside about
$3. The cap is only this script's promise: set a budget on the key in Vercel too.

**The ElevenLabs way.** Paste the prompt into the website, attach the files `references` writes, and
save each result as `.art-staging/<id>/<step>-1.png` (or `.mp4`). Then write the manifest entry by
hand from the `json` block below, with `"tool": "ElevenLabs"`, the `flowId` and the generation ids.

## Judging

Three judges, each alone, with the README's lenses (welfare and safeguarding, art direction, product
delight), score the README's criteria from 1 to 5 on the built file, at display size, on light and
dark. The README's gates apply to every piece. A piece also fails if any check under it fails:
these are yes or no, and one "no" from one judge is enough. A drawing beside an old one that isn't
plainly the same animal does not ship.

## living-cat-lick

Footer, over today's cat, 80 to 96 px. The first frame is today's cat herself; the script puts her
own pixels there, and warns when a later frame doesn't meet her. She lifts her paw
(frames 0 to 3), licks it three times (4 to 9, repeated), and lowers it.

Send: the last frame of `living/living-cat.webp`, enlarged on green (`site:living-cat`).

```json
{
  "title": "Street cat licking her paw",
  "whyChosen": "Footer of every page: once awake, the cat has a wash, as cats do when they feel at home.",
  "steps": [
    {
      "name": "lick",
      "make": "image",
      "references": ["site:living-cat"],
      "background": "opaque"
    },
    {
      "name": "motion",
      "make": "video",
      "first": "site:living-cat",
      "last": "lick",
      "seconds": 4,
      "side": 960
    }
  ],
  "build": {
    "folder": "living",
    "kind": "living",
    "over": "living-cat",
    "repeatFrom": 4,
    "dieCut": 2,
    "dieCutOpen": 1,
    "maxEdge": 228,
    "quality": 80,
    "source": { "type": "video", "frames": 10 }
  }
}
```

```text lick
Edit of the input image. Keep the same orange-and-white street cat exactly: the same face, ears,
whiskers, orange stripes, white chest and belly, the same tail curled round from the right in front of
her feet, the same warm brown-black hand-inked outlines and flat gouache fills with subtle grain, the
same camera angle, framing, position, scale and colours, and the same perfectly flat pure green
(#00FF00) background. Change only two things. First, her front leg on the left side of the picture is
lifted and bent, so its white paw is held up just in front of her mouth, with the soft pads turned
towards her; the other front leg stays straight and still, and carries her. Second, her head is dipped
by only a few degrees towards that paw, her eyes are closed in calm, happy crescents, and the tip of
her small pink tongue touches the paw. Her back, hips, tail and other three feet do not move by a
pixel. She has four legs in all, and no paw is left where the lifted one stood. The cat stays the same
size, in the same place. Nothing else changes: no new objects, no ground line, no shadow, no collar, no
text, no people or hands, no green on the cat. Keep the background flat pure green; do not make it
transparent.
```

```text motion
Locked-off static shot, the camera never moves and never zooms. The orange-and-white street cat sits
upright, looking at the viewer. In one easy movement she lifts the front paw on the left side of the
picture to her mouth, dips her head by only a few degrees and closes her eyes. Then she licks the paw
with short, slow, even strokes of her small pink tongue, at least three full strokes, each starting low
on the paw and ending high, always in the same place. Only her head, neck and that one front leg move.
Her body, hips, tail, the other three feet and the flat pure green background stay perfectly still. Calm,
natural cat movement at an unhurried pace. She never looks away, stands up, yawns or shows her teeth. No
people, no text, no audio.
```

Pick ten frames: `0`, three on the way up, then one whole stroke in six (tongue in, low, middle,
high, leaving, in). The last must lead back into the fifth without a jump. If the flank or tail
shimmers, add `"moving": [0, 0, 0.75, 1]` to the entry, the part that may move as fractions of the
frame, and build again.

- Beside today's cat, the same cat: stripes, face, white parts, line and colour.
- Switching between today's cat and frame 1, nothing but the head, neck and one leg moves.
- Four legs in every frame. No ghost of the lowered paw.
- At 80 px it reads as licking a paw: not waving, not biting, not a hurt paw.
- The three licks look even, and the end meets today's pose without a jump.
- `art:build` gives no "doesn't meet living-cat" warning, and the file is at most 65 KB.

## living-kitten-peek

Home page, top edge of the main photo, 64 to 96 px. It rises from behind the photo (the page moves it,
so the drawing must not), glances aside, flicks an ear three times and watches.

Send: `stickers/sticker-kitten.webp` for the kitten's colours, and the last frame of
`living/living-cat.webp` for how the face is drawn, both enlarged on green.

```json
{
  "title": "Kitten peeking over an edge",
  "whyChosen": "Home hero: a kitten looks over the top of the main photo to see who has come.",
  "steps": [
    {
      "name": "start",
      "make": "image",
      "references": ["site:sticker-kitten", "site:living-cat"],
      "background": "opaque"
    },
    {
      "name": "motion",
      "make": "video",
      "first": "start",
      "last": "start",
      "seconds": 4,
      "side": 960
    }
  ],
  "build": {
    "folder": "living",
    "kind": "living",
    "repeatFrom": 3,
    "dieCut": 2,
    "dieCutOpen": 1,
    "openBottom": true,
    "maxEdge": 188,
    "source": { "type": "video", "frames": 7 }
  }
}
```

```text start
The orange-and-white kitten from the first input image, now awake, peeking over the top of a flat edge
that we do not see. Draw its face the way the cat in the second input image is drawn, but as a young
kitten: a rounder head, bigger ears for its size and wide, bright amber eyes. Only its two upright ears,
its forehead, its eyes, its small pink nose and its two white front paws show. The paws are set wide
apart, one on each side of the face, resting on the unseen edge with the toes folded over it. The bottom
edge of the picture cuts the kitten off in one straight, level line just below its nose and paws; there
is no body, no wall and no ledge. The kitten is centred and fills about 80% of the width of the picture,
and from ear tips to paws it is no taller than half the width of the picture. At least 8% empty margin
at the left and right, and all the empty space above it. Seen straight from the front, at its eye level.
It looks at the viewer with calm, friendly curiosity. Warm brown-black hand-inked outlines with gentle
line-weight variation, flat gouache fills with subtle grain, rounded friendly shapes, soft light from
the upper left; a confident professional editorial illustration for a published Indian children's
picture book. Background: perfectly flat pure green (#00FF00), not transparent, with no green on the
kitten. Constraints: one kitten only, two ears and two paws; no collar, no text, no logo, no people or
hands, no shadow, no other objects.
```

```text motion
Locked-off static shot, the camera never moves and never zooms. The orange-and-white kitten peeks over
an unseen edge at the bottom of the picture. Its head and both paws stay exactly where they are the whole
time. It glances to one side with its eyes only, looks back at the viewer, and then flicks the ear on the
left side of the picture three times: each time the ear dips and springs back up, quick and light. It
ends exactly as it began, both ears up, looking at the viewer. It never rises, sinks, blinks for long,
opens its mouth or climbs. The flat pure green background stays perfectly still. No people, no text, no
audio.
```

Pick seven frames: `0`, the glance, eyes back; then one ear flick in four (half down, down, half up,
up). The last frame is what people without motion see.

- It is a kitten, not a small adult cat, and plainly of the same family as the footer cat.
- Two ears, two eyes, two paws, and nothing below the flat cut.
- The paws rest on the edge. It is looking, not hanging on or stuck.
- The head and paws don't shift between frames; only the eyes and one ear move.
- At 64 px the eyes read, on light and on dark.
- A built frame is at least one and a half times as wide as it is tall, so the kitten stays clear of
  the header. The file is at most 45 KB.

## living-puppy-bow

Beside "Competitions you can enter" on the home page, and when a school has registered, 72 to 112 px.
It drops into a play-bow, wags three times and stays down.

Send: `stickers/sticker-puppy.webp`, enlarged on green.

```json
{
  "title": "Puppy asking to play",
  "whyChosen": "Beside the competitions, and when a school joins: a play-bow is how a dog says come and play.",
  "steps": [
    {
      "name": "start",
      "make": "image",
      "references": ["site:sticker-puppy"],
      "background": "opaque"
    },
    {
      "name": "end",
      "make": "image",
      "references": ["start"],
      "background": "opaque"
    },
    {
      "name": "motion",
      "make": "video",
      "first": "start",
      "last": "end",
      "seconds": 4,
      "side": 960
    }
  ],
  "build": {
    "folder": "living",
    "kind": "living",
    "repeatFrom": 4,
    "dieCut": 2,
    "ground": true,
    "maxEdge": 220,
    "source": { "type": "video", "frames": 8 }
  }
}
```

```text start
The fawn Indie puppy from the input image, a young Indian pariah dog: the same face, the same white chest
blaze and white paw tips, the same short, smooth fawn coat, one ear up and one flopped. It now stands on
all four legs in a three-quarter side view, facing left, bright and curious, looking at the viewer, its
thin tail held up in a loose curve. Never fluffy, never a Shiba Inu, a Spitz or a fox. All four feet stand
on one implied, level ground line at about 82% of the picture's height; the line itself is not drawn. The
puppy is centred and about 55% of the picture's height tall, with at least 15% empty margin on every
side, so there is room for it to stretch and for its tail to wag. Warm brown-black hand-inked outlines
with gentle line-weight variation, flat gouache fills with subtle grain, rounded friendly shapes, soft
light from the upper left; a confident professional editorial illustration for a published Indian
children's picture book. Background: perfectly flat pure green (#00FF00), not transparent, with no green
on the puppy. Constraints: one puppy only, four legs, one tail; no collar, no lead, no ball or other
objects, no text, no logo, no people or hands, no shadow.
```

```text end
Edit of the input image. Keep the same fawn Indie puppy, its face, ears, white blaze and paw tips, the same
camera angle, scale, colours and ground line, the same drawing style and the same perfectly flat pure green
(#00FF00) background exactly. Change only its pose, to a play-bow: its chest and elbows are down on the
ground, its two front legs are stretched out flat in front of it to the left, its back legs stand straight,
so its hips are up in the air, and its tail is high and in mid-wag. Its head is up, looking at the viewer
with soft, bright eyes and a gently closed, smiling mouth. Its back feet have not moved, and the puppy
stays fully inside the picture with at least 12% empty margin on every side. Nothing else changes: no new
objects, no text, no people or hands, no green on the puppy. Keep the background flat pure green; do not
make it transparent.
```

```text motion
Locked-off static shot, the camera never moves and never zooms. The fawn Indie puppy stands looking at the
viewer, then drops its chest and front legs to the ground in one quick, happy play-bow, hips up in the air.
It holds the bow quite still, and only its tail wags: from side to side in wide, even sweeps, at least four
times. Its back feet never leave their place. The flat pure green background stays perfectly still. Light,
playful, natural dog movement. It never barks, jumps, turns, comes closer or shows its teeth. No people, no
text, no audio.
```

Pick eight frames: `0`, two on the way down, the bow; then one wag there and back in four. The last frame
is what people without motion see, so the tail must be up.

- It reads as an invitation to play: not stretching, not hurt, not hiding, not begging.
- An Indie puppy, the sticker's own: not fluffy, not a fox.
- Four legs, one tail, no teeth.
- Its feet stay on one line and it doesn't slide.
- The three wags are even. The file is at most 75 KB.

## living-myna-poses

The helper's bird, 36 to 64 px. Seven drawings, not a film: the bird changes pose when the helper starts
something new. In this order: resting, thinking, looking at your account, reading the site, finding help
near you, looking on the web, writing.

Send: `stickers/sticker-common-myna.webp`, enlarged on green, for the first pose; the first pose for all
the others.

```json
{
  "title": "Myna at work, in seven poses",
  "whyChosen": "The helper's bird: what it is doing shows in how it stands.",
  "steps": [
    {
      "name": "rest",
      "make": "image",
      "references": ["site:sticker-common-myna"],
      "background": "transparent"
    },
    {
      "name": "thinking",
      "make": "image",
      "references": ["rest"],
      "background": "transparent"
    },
    {
      "name": "checking-account",
      "make": "image",
      "references": ["rest"],
      "background": "transparent"
    },
    {
      "name": "reading-site",
      "make": "image",
      "references": ["rest"],
      "background": "transparent"
    },
    {
      "name": "finding-help",
      "make": "image",
      "references": ["rest"],
      "background": "transparent"
    },
    {
      "name": "searching-web",
      "make": "image",
      "references": ["rest"],
      "background": "transparent"
    },
    {
      "name": "writing",
      "make": "image",
      "references": ["rest"],
      "background": "transparent"
    }
  ],
  "build": {
    "folder": "living",
    "kind": "living",
    "dieCut": 2,
    "maxEdge": 120,
    "source": { "type": "poses" }
  }
}
```

```text rest
The common myna from the input image, exactly the same bird: brown body, black head, yellow bill and
yellow eye patch, yellow legs. It stands at ease in a three-quarter side view, facing right, on an
invisible surface with both feet visible, wings folded, bill closed, looking at the viewer with a bright,
kind eye. The bird is centred, its feet at 80% of the picture's height and its head at about 25%, with at
least 15% empty margin on every side. Warm brown-black hand-inked outlines with gentle line-weight
variation, flat gouache fills with subtle grain, rounded friendly shapes, soft light from the upper left; a
confident professional editorial illustration for a published Indian children's picture book. Background:
fully transparent, nothing behind or under the bird. Constraints: one bird only, two legs, no hat, glasses or
clothes, no text, no logo, no people or hands, no shadow, no other objects.
```

```text thinking
Edit of the input image. Keep the same common myna, its colours, the drawing style, its size, and both feet
in exactly the same place. Change only its pose: its head is tilted well over to one side, as a myna does
when it listens, and it looks up and away, thinking. Bill closed, wings folded. Nothing else changes: no new
objects, no text, no question mark, no people or hands. Background: fully transparent.
```

```text checking-account
Edit of the input image. Keep the same common myna, its colours, the drawing style, its size, and both feet
in exactly the same place. Change only its pose, and add one thing: it leans forward and looks down
closely at a small, plain, cream paper folder that lies open in front of its feet, its pages quite blank.
Bill closed, wings folded. Nothing else changes: no writing, letters, numbers or lines on the paper, no logo,
no people or hands. Background: fully transparent.
```

```text reading-site
Edit of the input image. Keep the same common myna, its colours, the drawing style, its size, and both feet
in exactly the same place. Change only its pose, and add one thing: it turns a page of a small open picture
book in front of its feet, holding the page's corner lightly in the tip of its bill. The pages are quite
blank. Wings folded. Nothing else changes: no writing, letters, numbers or pictures on the pages, no logo, no
people or hands. Background: fully transparent.
```

```text finding-help
Edit of the input image. Keep the same common myna, its colours, the drawing style, its size, and both feet
in exactly the same place. Change only its pose: it stretches up tall, neck long, and looks far into the
distance to the right, like a bird on a rooftop looking for a friend. Bill closed, wings folded. Nothing else
changes: no new objects, no text, no map, no people or hands. Background: fully transparent.
```

```text searching-web
Edit of the input image. Keep the same common myna, its colours, the drawing style, its size, and both feet
in exactly the same place. Change only its pose: its wings are half open, showing the white patches a myna
has on them, and its head is turned to look back over its shoulder, as if it had just flown in with news.
Bill closed. The open wings stay inside the picture with at least 8% empty margin. Nothing else changes: no
new objects, no text, no people or hands. Background: fully transparent.
```

```text writing
Edit of the input image. Keep the same common myna, its colours, the drawing style, its size, and both feet
in exactly the same place. Change only its pose, and add two things: it holds a short, plain yellow pencil
crosswise in its bill and looks down, pleased, at one small blank sheet of cream paper in front of its feet.
Wings folded. Nothing else changes: no writing, letters, numbers or drawing on the paper, no logo, no people or
hands. Background: fully transparent.
```

- One and the same bird in all seven, and the same bird as the site's myna sticker: black head, yellow
  patch behind the eye, brown body.
- A common myna, not a hill myna, a starling or a crow.
- The feet stay in one place when the poses are flicked through.
- No marks on any paper that could be read as writing.
- At 36 px each pose is different from the resting one. None looks worried, scolding or hurt.
- The file is at most 40 KB.

## peek-puppy

Behind the first "Find your next step" card on the home page, 44 to 56 px. The card hides everything
below the flat cut.

Send: `stickers/sticker-puppy.webp`, enlarged on green.

```json
{
  "title": "Puppy looking over a card",
  "whyChosen": "Home, first quick link: a puppy looks over the card, as curious as the visitor.",
  "steps": [
    {
      "name": "drawing",
      "make": "image",
      "references": ["site:sticker-puppy"],
      "background": "transparent"
    }
  ],
  "build": {
    "folder": "stickers",
    "kind": "sticker",
    "removeBackground": true,
    "dieCut": 2,
    "openBottom": true,
    "maxEdge": 100,
    "source": { "type": "image" }
  }
}
```

```text drawing
The fawn Indie puppy from the input image, the same face and colours, one ear up and one flopped, peeking
over the top of a flat edge that we do not see. Only its ears, forehead, eyes and black nose show, seen
straight from the front, with its white paw tips folded over the unseen edge on each side of its face. The
bottom edge of the picture cuts the puppy off in one straight, level line just below its nose and paws;
there is no body, no wall and no ledge. The puppy is centred and fills about 75% of the width of the
picture, with at least 10% empty margin at the left, right and top. It looks at the viewer, bright and
curious. Never fluffy, never a Shiba Inu, a Spitz or a fox. Warm brown-black hand-inked outlines with gentle
line-weight variation, flat gouache fills with subtle grain, rounded friendly shapes, soft light from the
upper left; a confident professional editorial illustration for a published Indian children's picture book.
Background: fully transparent, nothing behind the puppy. Constraints: one puppy only, two ears and two paws;
no collar, no text, no logo, no people or hands, no shadow, no other objects.
```

- The sticker's own puppy, an Indie, not fluffy.
- Two ears, two eyes, two paws. A flat, level cut and nothing below it.
- At 44 px the eyes read. It looks curious, not trapped or sad.
- The three peeks look like one set: same line, same size of head, same light. If one fails, none ships.

## peek-sparrow

Behind the second card, 44 to 56 px.

Send: `portraits/portrait-house-sparrow.webp`, enlarged on green.

```json
{
  "title": "House sparrow looking over a card",
  "whyChosen": "Home, second quick link: a house sparrow, back at the window, looks over the card.",
  "steps": [
    {
      "name": "drawing",
      "make": "image",
      "references": ["site:portrait-house-sparrow"],
      "background": "transparent"
    }
  ],
  "build": {
    "folder": "stickers",
    "kind": "sticker",
    "removeBackground": true,
    "dieCut": 2,
    "openBottom": true,
    "maxEdge": 100,
    "source": { "type": "image" }
  }
}
```

```text drawing
The male house sparrow from the input image: grey crown, chestnut nape, small black bib and pale grey-white
cheeks, fluffed up and cheerful, popping up from behind the top of a flat edge that we do not see. Only its
round head and the top of its fluffy chest show, in a three-quarter front view, its head tilted a little to
one side and its short, dark, cone-shaped beak closed. The bottom edge of the picture cuts the sparrow off in
one straight, level line across its chest; there are no feet, no wall and no ledge. The sparrow is centred and
fills about 65% of the width of the picture, with at least 10% empty margin at the left, right and top. It
looks at the viewer with one bright, dark eye. Warm brown-black hand-inked outlines with gentle line-weight
variation, flat gouache fills with subtle grain, rounded friendly shapes, soft light from the upper left; a
confident professional editorial illustration for a published Indian children's picture book. Background:
fully transparent, nothing behind the bird. Constraints: one bird only; no text, no logo, no people or hands,
no shadow, no other objects.
```

- A male house sparrow: grey crown, chestnut behind the eye, black bib, pale cheek. Not a tree sparrow
  (brown crown, black spot on the cheek).
- One beak, closed. A flat, level cut and nothing below it.
- At 44 px it reads as a sparrow, and sits with the puppy and the cow as one set.

## peek-cow

Behind the third card, 56 px, wide screens only.

Send: `portraits/portrait-cow.webp`, enlarged on green.

```json
{
  "title": "Cow looking over a card",
  "whyChosen": "Home, third quick link: a neighbourhood cow looks over the card, one ear out sideways.",
  "steps": [
    {
      "name": "drawing",
      "make": "image",
      "references": ["site:portrait-cow"],
      "background": "transparent"
    }
  ],
  "build": {
    "folder": "stickers",
    "kind": "sticker",
    "removeBackground": true,
    "dieCut": 2,
    "openBottom": true,
    "maxEdge": 100,
    "source": { "type": "image" }
  }
}
```

```text drawing
The cream zebu cow from the input image, with the same short horns and long ears, looking over the top of a
flat edge that we do not see. Only its horns, ears, forehead, large, dark, gentle eyes and the top of its
muzzle show, seen straight from the front; one long ear hangs down and the other is held straight out
sideways. The bottom edge of the picture cuts the cow off in one straight, level line across its muzzle, just
below the eyes and above the nostrils; there is no neck, no bell, no wall and no ledge. The cow is centred
and fills about 80% of the width of the picture from ear to ear, with at least 8% empty margin at the left,
right and top. It looks at the viewer, calm and mildly curious. Warm brown-black hand-inked outlines with
gentle line-weight variation, flat gouache fills with subtle grain, rounded friendly shapes, soft light from
the upper left; a confident professional editorial illustration for a published Indian children's picture
book. Background: fully transparent, nothing behind the cow. Constraints: one cow only, two horns and two
ears; no rope, no nose ring, no garland, no mark on the forehead, no text, no logo, no people or hands, no
shadow, no other objects.
```

- The same cream zebu as the portrait. No rope, nose ring or mark on the forehead.
- Two horns, two ears, two eyes. A flat, level cut and nothing below it.
- At 56 px the sideways ear reads as an ear. The cow looks at ease, not penned in.
- One set with the puppy and the sparrow.
