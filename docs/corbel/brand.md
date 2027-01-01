# Corbel+ brand

Settled 1 January 2027. Supersedes anything that says the product is called
Corbel on its own.

## The name

**Corbel+**, with the plus set full size on the baseline. Not "Corbel Plus"
spelled out, which reads as a pricing tier sitting above a cheaper Corbel.
Not "nvelope", which is a different product.

The plus is editorial, not technical. A `+` is illegal or unsafe in package
names, environment variables, CSS classes, database identifiers and URL slugs,
so **code identifiers stay `corbel`**. The plus belongs to anything a person
reads. Nobody should "fix" a `corbel` symbol to match the wordmark, and nobody
should drop the plus from a user-facing string because the symbol beside it
lacks one.

## The mark

Three corbel courses, each cantilevering further as it rises. A corbel is a
stepped bracket that projects from a wall to carry load above it, which is the
word the product is named after and the reason the shape is not arbitrary.

It is also a sorted bar chart. That double reading is the proposition: building
language for the architects, data language for what the platform sells.

### It is the next term in October's sequence

`docs/brand/october-logomark.svg` is two rectangles: 410 and 328 wide, 68 tall,
46 apart. The step between them is 82. Corbel+ continues it:

| Course | Width |
|---|---|
| Top | 410 |
| Middle | 328 |
| Bottom | 246 |

Same bar height, same gap, same step. October uses the first two terms and
Corbel+ uses three. The family resemblance is arithmetic rather than a
judgement call, which is why the two marks sit together without either looking
like a variant of the other.

`docs/brand/corbel-logomark.svg` carries `fill="currentColor"` so a tenant's
accent drives it from CSS.

## The app icon

`docs/brand/corbel-icon.svg`, with PNGs at 512, 192, 180, 32 and 16.

**Black in every tenant, deliberately.** The icon sits on a home screen and in
a dock, where its job is to identify the product rather than the licensee. That
also removes a whole category of work: no per-licence icon generation, no
storage, no cache invalidation when somebody changes their colour.

Verified legible at 16px, which is the browser tab and the hardest case.

## What a tenant controls

Logo top left, accent colour, typeface, and in time an in-app icon. `logo_url`
and `accent_colour` already exist on the organisations table; typeface and icon
columns do not yet.

The app icon is the exception, as above.

## Parked

A set of section icons built from the same courses, varying the arrangement per
area of the app. The system works and eight were drawn, but two collided with
affordances users already know: three equal bars is a hamburger menu, three
narrow bars is an overflow menu. That leaves about six usable variants before
the silhouettes blur at 20px. Revisit when the information architecture is
settled enough to know how many sections actually need an icon.

## Not produced here

An outlined wordmark. That needs October's real typeface, which is not in this
repo. The lockup in the concept sheets used a substitute face and should not be
traced.
