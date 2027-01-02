# Programmatic SEO, scoped on Falcon Enamelware

Written 30 November 2026, after Daniel asked to scope a programmatic build for
Falcon and said the capability has "always been something i want for clients and
me".

Built as an Corbel capability, proved on Falcon. Falcon is the right first client
because its catalogue is a real dataset with per-row facts, which is the only
condition under which programmatic SEO works rather than gets penalised.

---

## The headline, before the plan

**Falcon supports roughly 200 to 260 good pages, not thousands.**

Byword's pitch is "one template, thousands of pages", and its template gallery
is built on `{service} in {city}` and `{product} for {industry}`. Those multiply
cleanly because the variable is a list someone else maintains: every UK town, or
every SaaS category. Falcon has 40 product types. Nothing about it multiplies to
thousands without inventing an axis that carries no real difference.

The number matters because the failure mode is specific. Google's scaled content
abuse policy targets pages "generated for the primary purpose of manipulating
search rankings and not helping users", and it is method-agnostic. 800 pages
where 760 say the same thing with a noun swapped is exactly that case. 220 pages
each carrying a figure nobody else publishes is not.

So the deliverable is a smaller, defensible set. If the ambition is thousands,
Falcon is the wrong client for it and the honest answer is that the catalogue
does not support it.

---

## What Falcon actually has

40 product types, from `dev/falcon-image-tagger/dropbox_tagger.py`, which lists
them for the vision tagger:

| Family | Count | Examples |
|---|---|---|
| Plates and bowls | 10 | Oval Plate, 24cm Plate, Deep Plate, 12cm Bowl, Fruit Bowl |
| Cups and drinkware | 5 | Mug, Espresso Cup, Tumbler, Mini Tumbler, Tall Tumbler |
| Jugs | 3 | 1 Pint, 2 Pint, 3 Pint |
| Bakeware and tins | 8 | Pie Dish, Bake Set, Loaf Tin, Cake Tin, Cake Stand |
| Trays, pots, serving | 9 | Serving Tray, Utensil Pot, Teapot, Soap Dish, Dog Bowl |
| Fabricware | 4 | Apron, Tea Towel, Oven Gloves, Tote Bag |

Three Shopify stores: UK, US and EU (`docs/falcon-back-in-stock/README.md`).

Per-product facts that genuinely differ, and therefore can carry a page:
capacity, dimensions, weight, price, colourway availability, what it nests with.

---

## The patterns, and which ones survive scrutiny

### Rejected: care and compatibility per product

The obvious first idea, and wrong. "Is the Falcon Mug oven safe?" and "Is the
Falcon 3 Pint Jug oven safe?" have the same answer, because the material is the
same. 40 pages, 39 of them redundant, which is the scaled content abuse case
precisely.

**Do this instead, and it is better:** one page per question with a 40-row
table. "Which Falcon enamelware is oven safe?" is a page an answer engine has to
cite because the table is the answer, and it cannot be lifted in a sentence.
About 6 pages total, and they will outperform the 240.

This is the single most valuable finding in this document, and it is an argument
against building the thing in the obvious way.

### Accepted: within-family comparison — about 60 pages

"1 Pint vs 2 Pint Jug", "12cm Bowl vs Deep Plate", "Loaf Tin vs Square Bake
Tray". Real decisions a buyer actually makes, with genuinely different content:
capacity, dimensions, price, what each is for.

Only sensible within a family. Across families it is nonsense ("Teapot vs Dog
Bowl"), and generating the full cross-product is how a page set becomes
indefensible.

| Family | Products | Sensible pairs |
|---|---|---|
| Plates and bowls | 10 | ~25 |
| Drinkware | 5 | ~10 |
| Jugs | 3 | 3 |
| Bakeware | 8 | ~15 |
| Trays and pots | 9 | ~8 |

Around **60**, after dropping pairs nobody would compare.

### Accepted: material comparison — about 30 pages

"Enamel vs stainless steel mug", "enamel vs ceramic plate", "enamel vs cast iron
bakeware". Eight categories against three or four materials. Each genuinely
different, each commercial intent, and Falcon has a real answer on weight,
chipping, heat and lifespan.

### Accepted: specification pages — about 40 pages

"Falcon 2 Pint Jug dimensions and capacity". One per product, each carrying
numbers nobody else publishes in a quotable form. Thin individually, which is
the risk, so each needs the spec table plus genuine context: what it holds in
real terms, what it nests with, what it weighs when full.

**These are the ones to cut first if the set looks thin.** They are the weakest
of the three accepted patterns.

### Accepted: use-case collections — about 15 pages

"Enamel camping tableware", "enamel bakeware for the Aga", "enamel tableware for
weaning". The use case is the page, with products inside it. Not strictly
programmatic, but it comes from the same data and the same generation run, and
it is where commercial intent actually sits.

### Total

| Pattern | Pages | Confidence |
|---|---|---|
| Compatibility tables | 6 | High |
| Within-family comparison | 60 | High |
| Material comparison | 30 | High |
| Specification | 40 | Medium — cut first |
| Use-case collections | 15 | High |
| **Per store** | **~151** | |
| **Across UK, US, EU** | **~453** | See the multi-store risk |

---

## What has to be built

### Phase 1 — the data spine (2 days)

Corbel has no product table. `connectors/shopify.js` fetches products for reporting
only: first 250, fields `id,title,status,variants,product_type`, no pagination,
no metafields, no images, no body.

Needs: a `catalog_products` and `catalog_variants` pair, a fetch that pages
properly and pulls metafields and images, and a nightly refresh. Without
metafields there are no dimensions or capacity, and without those there is no
per-row fact, and without that there is no defensible page.

**Check before building:** Falcon must actually hold dimensions and capacity in
Shopify metafields. If those live only in the product description as prose, this
phase grows by a day to extract them, and they need checking by hand.

### Phase 2 — patterns and generation (3 days)

A pattern is a row set plus a brief plus a shape, not a title template with
slots. The generation reuses what already exists: `pageTypes.js` for the
comparison and cost shapes, `yoastScore.js` for the thresholds, the one-rewrite
mend loop, `citationStructure.scorePage` for whether the page is quotable, and
`contentStyle.js` for illustrations if they are wanted.

New: the pattern definitions, the row-set queries, and a differentiation gate —
a check that rejects a generated set where pages are too similar to each other.
That gate is the thing that keeps this on the right side of the policy, and it
does not exist in Byword as far as their page describes.

### Phase 3 — publishing to Shopify (2 days, plus a blocker)

**Blocker.** Corbel's Shopify connector requests 13 scopes, all read-only. There is
no `write_content`. `contentPublish.publishToShopify` posts to
`blogs/{id}/articles.json`, which needs `write_content`, so that path would 403
today and presumably always has.

Fixing it means adding the scope and **re-authorising all three Falcon stores**,
which is a client-facing action, not a code change.

Then the destination decision, which is Daniel's:

| Where | URL | Effort | Note |
|---|---|---|---|
| Blog articles | `/blogs/…` | Low | Works with `write_content` alone. Reads as editorial, which suits comparisons |
| Pages | `/pages/…` | Low | Better for specification and compatibility pages |
| Metaobjects + template | custom | High | The correct answer at thousands. Overkill at 150 |

Recommendation: **pages for specifications and compatibility, blog articles for
comparisons.** Both need only `write_content`.

### Phase 4 — internal linking and measurement (1 day)

Orphan pages do not rank. Every generated page links to its siblings and up to
its family, and the family pages link down. This is a graph the generator builds,
not an afterthought, and it is the second thing Byword's page does not mention.

Measurement: the existing rank tracking, plus AI visibility prompts aimed at the
questions these pages answer, so there is a before and after.

**Total: 8 days**, plus the re-auth, plus the metafield check.

---

## Risks, in order of how much they would cost

**1. The pages are too similar to each other.** The whole premise fails here, and
it fails as a penalty rather than as a disappointment. Mitigated by the
differentiation gate in phase 2 and by the 30-page pilot below.

**2. Three stores, one page set.** UK, US and EU with near-identical English
content is duplicate content across domains. Needs hreflang, and the prices and
spellings must genuinely differ, not just the currency symbol. **Do not build
all three.** Build UK, prove it, then decide.

**3. The metafields may not exist.** Phase 1 assumes structured specs. If Falcon
keeps dimensions in prose, the data spine is softer and the per-page facts get
weaker.

**4. Shopify re-auth needs the client.** Three stores, and it is a permissions
change on their commerce platform, so it needs explaining rather than just doing.

**5. Nobody searches for some of this.** "12cm Bowl vs Deep Plate" is a real
decision and may still have no volume. Validate the comparison list against
actual data before generating 60 of them. Corbel has DataForSEO; use it.

---

## What I would do first

**A 30-page pilot on the UK store, inside the 8 days rather than on top.**

Ten within-family comparisons, ten material comparisons, six compatibility
tables, four use-case collections. Publish, wait three to four weeks, and look
at indexation, impressions and whether any of them get cited in an AI answer.

That is the honest test. If 30 pages built on the strongest patterns do not
earn anything, 200 will not either, and the remaining work stops. If they do,
the rest is the same machine run more times.

---

## Decisions needed from Daniel

1. **Pages, blog articles, or both?** My recommendation is above.
2. **UK only to start, or all three stores?** I would say UK only.
3. **Are dimensions and capacity in Shopify metafields, or in the product copy?**
   This changes phase 1.
4. **Who re-authorises the Shopify connections, and when?**
5. **Illustrations on these pages?** Falcon has real product photography and the
   image tagger has already matched it by product type, which is better than
   anything generated. My recommendation is to use the photography and skip
   Firefly entirely here.

---

## Why build it rather than buy Byword

Not a strong argument on features. Byword does the mechanical part and does it
now, for about $1 a page.

The argument is that the mechanical part is not where this succeeds or fails.
What decides it is the dataset, the differentiation gate, and the internal link
graph, and Byword's own feature page describes none of those. Corbel already holds
the Shopify data, the Yoast thresholds, the citation-structure scoring and the
rank tracking to measure the result.

If the answer were "thousands of pages, quickly", buy Byword. For 150 pages that
have to survive being looked at, the work is in the parts a generator does not do.
