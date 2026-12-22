#!/usr/bin/env python3
"""Pull structured content out of thedavidsonprize.com into JSON.

Text only. Image URLs are recorded, not downloaded; fetch.py does that, so a
content run stays cheap and repeatable.

Selectors were read off the live markup on 22 December 2026, not guessed:
  .breadcrumb            "Back to results <year>"
  h3.txt-large           project title
  .txt-medium.txt-uppercase  studio or team name (share buttons stripped)
  .body-copy             body, with <strong> acting as subheadings
  picture source[data-srcset]  the _large image, 2280px wide
  iframe                 the film embed
The <title> element carries the award status, e.g. "2026 finalist - PLAYDECK".
"""
import json, re, sys, time, urllib.request
from bs4 import BeautifulSoup

BR = "|@BR@|"  # sentinel standing in for <br> while a paragraph is split
UA = {"User-Agent": "Mozilla/5.0 (compatible; SiteMigration/1.0)"}

def get(url, tries=3):
    for n in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=45) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:
            if n == tries - 1:
                print(f"  FAILED {url}: {e}", file=sys.stderr)
                return None
            time.sleep(2 * (n + 1))

def clean(t):
    return re.sub(r"\s+", " ", (t or "")).strip()

def images(soup):
    """Prefer the _large variant from <source data-srcset>, fall back to the
    img's data-src. Keeps document order and drops duplicates."""
    out, seen = [], set()
    for pic in soup.select("figure picture"):
        url = None
        src = pic.find("source")
        if src and src.get("data-srcset"):
            url = src["data-srcset"].split(",")[0].strip().split(" ")[0]
        if not url:
            img = pic.find("img")
            if img and img.get("data-src"):
                url = img["data-src"]
        if url and url not in seen:
            seen.add(url)
            out.append(url)
    return out

AWARD_HEADINGS = {
    "winner": "winner",
    "people's choice prize": "peoples_choice",
    "peoples choice prize": "peoples_choice",
    "chair's highly commended": "highly_commended",
    "chairs highly commended": "highly_commended",
    "the finalists": "finalist",
    "the longlist": "longlist",
}

def award_map(year_html, year_url):
    """Award status lives on the year page, not the project page.

    Only 2026 project titles carry a word like "finalist"; every earlier year
    reads "The Davidson Prize - <title>", so the project page cannot tell you
    what a project won. The year page can: it is a run of h3 headings (WINNER,
    PEOPLE'S CHOICE PRIZE, THE FINALISTS, THE LONGLIST, JUDGES) with the
    relevant project links between them. Walk it in document order and keep
    the heading currently in force.

    A project can appear twice, as a longlist entry and again as the winner,
    sometimes under a different slug. The first, highest heading wins, because
    headings run from most to least distinguished.
    """
    s = BeautifulSoup(year_html, "lxml")
    out, current = {}, None
    for el in s.find_all(["h3", "a"]):
        if el.name == "h3":
            h = clean(el.get_text()).lower().replace("\u2019", "'")
            current = AWARD_HEADINGS.get(h)
            if h == "judges":
                current = None
        elif current and el.get("href") and "/awards/" in el["href"]:
            slug = el["href"].rstrip("/").split("/")[-1]
            out.setdefault(slug, current)
    return out

def split_on_breaks(p):
    """Return a paragraph's lines, split on <br>, since the credit lists are
    one paragraph with <br> between people rather than one paragraph each."""
    # A printable sentinel: lxml replaces NUL with U+FFFD, so a control
    # character does not survive the round trip.
    # A sentinel rather than "\n", and get_text with no separator: passing a
    # separator puts one between every text node, which splits "Name" from
    # ", Role" and makes a four-person credit list look like eight fragments.
    html = re.sub(r"<br\s*/?>", BR, str(p), flags=re.I)
    text = BeautifulSoup(html, "lxml").get_text()
    return [clean(l) for l in text.split(BR) if clean(l)]

def is_prose(text):
    """A sentence, as opposed to a credit line: long, or ending in a stop."""
    return len(text) > 150 or (len(text) > 80 and text.rstrip().endswith((".", "!", "?", "'", "\u2019")))

def credit_shaped(p, text):
    """Does this paragraph look like a credit rather than prose?

    Three formats are in use across the six years, all confirmed in the live
    markup on 22 December 2026:

      2026        a 'Team' heading, then one paragraph per person,
                  "Name, Role, Practice"
      2022-2025   one paragraph holding everyone, <br> between them,
                  "<strong>Name</strong>, Role"
      2021        one paragraph per credit,
                  "<strong>Practice</strong><br>Name" and sometimes a bare name

    A <br> together with a <strong> covers the last two. The first is caught by
    the 'Team' heading instead, so it does not need a shape test.
    """
    if is_prose(text):
        return False
    if p.find("br") and p.find("strong"):
        return True
    # "Name, Role" with the name emboldened and nothing else on the line.
    strong = p.find("strong")
    if strong and "," in text and len(text) < 120:
        name = clean(strong.get_text())
        return bool(name) and text.startswith(name)
    return False

def trailing_credits(paras):
    """Return how many of the final paragraphs are credits.

    Credits always sit at the end, after the prose, so take the trailing run of
    paragraphs that are not prose and accept the whole run if any one of them is
    credit-shaped. Testing each paragraph on its own fails: a run often ends on
    a line with no <strong> at all ("Connor Hughes, Music and Sound Editor") or
    starts with a list of disciplines, and stopping at the first paragraph that
    does not match on its own loses the rest of the block behind it.

    The run is capped so that a project whose whole body is short lines cannot
    have the body swallowed as credits.
    """
    run = 0
    for p, text in reversed(paras):
        if is_prose(text) or run >= 12:
            break
        run += 1
    if not run:
        return 0
    tail = paras[len(paras) - run:]
    return run if any(credit_shaped(p, t) for p, t in tail) else 0

def parse_judge_quotes(paras):
    """2021 pages carry 'The judges said:' and then one quote per judge, as
    "<strong>Name:</strong> 'quote'". Worth keeping as content rather than
    flattening into the body."""
    quotes, started = [], False
    for p, text in paras:
        if re.match(r"^the judges said", text, re.I):
            started = True
            continue
        if not started:
            continue
        strong = p.find("strong")
        if not strong:
            break
        name = clean(strong.get_text()).rstrip(":\u2018' ")
        body = clean(text[len(clean(strong.get_text())):]).lstrip(": ").strip("\u2018\u2019'\u201c\u201d ")
        if name and body:
            quotes.append({"judge": name, "quote": body})
        else:
            break
    return quotes

# Words that mark a credit fragment as a role rather than another person's
# name. Needed because roles in these credits are title-cased exactly like
# names, so "Rachel Anderson, Film Producer" and "Ashley Thomas, Mike Gatfield"
# are indistinguishable by capitalisation alone.
ROLE_WORDS = {
    "architect", "architects", "architecture", "architectural", "designer",
    "design", "producer", "production", "director", "engineer", "engineering",
    "artist", "writer", "writing", "editor", "photographer", "photography",
    "consultant", "consultancy", "psychologist", "teacher", "landscape",
    "graphic", "graphics", "software", "sound", "music", "film", "curator",
    "researcher", "research", "planner", "planning", "surveyor", "technologist",
    "illustrator", "animator", "developer", "strategist", "manager", "lead",
    "studio", "practice", "agency", "student", "academic", "professor",
    "sociologist", "ecologist", "economist", "maker", "fabricator", "poet",
    "videographer", "interdisciplinary", "creative", "visualiser", "modelmaker",
}

def looks_like_role(text):
    """True when a comma-separated fragment reads as a job title."""
    words = re.findall(r"[a-z]+", text.lower())
    return any(w in ROLE_WORDS for w in words)

def _overlaps(a, b):
    """True when either string contains the other, ignoring a trailing colon."""
    a, b = a.strip(" :"), b.strip(" :")
    return bool(a) and bool(b) and (a in b or b in a)

def parse_credit_paragraph(p):
    """Turn one credit paragraph into {name, role, practice} records.

    2026 and 2022-2025 put the person first: "Name, Role, Practice" or
    "Name, Role". 2021 puts the practice first, on its own line, with the
    people under it: "<strong>Pliarch</strong><br>Petros Ioannou", so there the
    first line is a practice and the rest are names belonging to it.
    """
    lines = split_on_breaks(p)
    if not lines:
        return []

    strong = p.find("strong")
    first_is_practice = (
        strong
        and len(lines) > 1
        and "," not in lines[0]
        # The emboldened part sits inside the first line, which is not always
        # the whole of it: "Studio <strong>Yume</strong>" is one practice name
        # split across plain text and the tag.
        and _overlaps(clean(strong.get_text()), lines[0])
    )

    out = []
    if first_is_practice:
        practice = lines[0]
        for line in lines[1:]:
            parts = [n.strip() for n in line.split(",") if n.strip()]
            if not parts:
                continue
            # "Rachel Anderson, Film Producer" is one person with a role;
            # "Ashley Thomas, Mike Gatfield" is two people at one practice.
            if len(parts) > 1 and looks_like_role(parts[-1]):
                out.append({
                    "name": parts[0],
                    "role": ", ".join(parts[1:]),
                    "practice": practice,
                })
            else:
                for name in parts:
                    out.append({"name": name, "role": "", "practice": practice})
        return out

    for line in lines:
        parts = [x.strip() for x in line.split(",")]
        out.append({
            "name": parts[0] if parts else line,
            "role": parts[1] if len(parts) > 1 else "",
            "practice": ", ".join(parts[2:]) if len(parts) > 2 else "",
        })
    return out

def body_and_team(node):
    """Separate prose, judge quotes and team credits."""
    paras = []
    for p in node.find_all("p"):
        txt = clean(p.get_text(" "))
        if txt:
            paras.append((p, txt))

    quotes = parse_judge_quotes(paras)
    quoted = {q["judge"] for q in quotes}

    # An explicit Team heading, where there is one, beats the shape test.
    team, cut = [], len(paras)
    for i, (p, txt) in enumerate(paras):
        if txt.lower() in ("team", "the team"):
            cut = i
            for q, _ in paras[i + 1:]:
                team += parse_credit_paragraph(q)
            break
    if not team:
        n = trailing_credits(paras)
        if n:
            cut = len(paras) - n
            for q, _ in paras[cut:]:
                team += parse_credit_paragraph(q)

    body, in_quotes = [], False
    for p, txt in paras[:cut]:
        if re.match(r"^the judges said", txt, re.I):
            in_quotes = True
            continue
        if in_quotes:
            strong = p.find("strong")
            if strong and clean(strong.get_text()).rstrip(":\u2018' ") in quoted:
                continue
            in_quotes = False
        strong = p.find("strong")
        is_heading = strong and clean(strong.get_text()) == txt
        body.append({"type": "heading" if is_heading else "text", "text": txt})

    return body, team, quotes

def parse_project(url, html, awards=None):
    s = BeautifulSoup(html, "lxml")
    bc = clean(s.select_one(".breadcrumb").get_text()) if s.select_one(".breadcrumb") else ""
    year = re.search(r"(\d{4})", bc or url)
    title_el = s.select_one("h3.txt-large") or s.find("h3")
    studio_el = s.select_one(".is-sticky .txt-medium.txt-uppercase")
    studio = ""
    if studio_el:
        share = studio_el.select_one(".share")
        if share:
            share.decompose()
        studio = clean(studio_el.get_text(" "))
    body_el = s.select_one(".body-copy")
    paras, team, quotes = body_and_team(body_el) if body_el else ([], [], [])
    iframe = s.find("iframe")
    return {
        "type": "project",
        "url": url,
        "slug": url.rstrip("/").split("/")[-1],
        "year": int(year.group(1)) if year else None,
        "title": clean(title_el.get_text()) if title_el else "",
        "studio": studio,
        "award": (awards or {}).get(url.rstrip("/").split("/")[-1], "longlist"),
        "strapline": paras[0]["text"] if paras and paras[0]["type"] == "heading" else "",
        "body": paras,
        "team": team,
        "judge_quotes": quotes,
        "images": images(s),
        "film": iframe.get("src") if iframe else None,
    }

def parse_story(url, html):
    s = BeautifulSoup(html, "lxml")
    title_el = s.select_one("h3.txt-large") or s.find("h3")
    body_el = s.select_one(".body-copy")
    paras, _, _ = body_and_team(body_el) if body_el else ([], [], [])
    return {
        "type": "story",
        "url": url,
        "slug": url.rstrip("/").split("/")[-1],
        "title": clean(title_el.get_text()) if title_el else clean(s.title.string if s.title else ""),
        "body": paras,
        "images": images(s),
    }

def parse_generic(url, html):
    s = BeautifulSoup(html, "lxml")
    for bad in s(["script", "style", "nav", "footer"]):
        bad.decompose()
    return {
        "type": "page",
        "url": url,
        "slug": url.rstrip("/").split("/")[-1] or "home",
        "title": clean(s.title.string if s.title else ""),
        "headings": [clean(h.get_text()) for h in s.find_all(["h1", "h2", "h3"])],
        "text": s.get_text("\n", strip=True),
        "images": images(s),
    }

def main():
    urls = json.load(open(sys.argv[1]))
    out = {"projects": [], "stories": [], "pages": [], "errors": []}

    # Build the slug -> award map from the year pages before touching projects.
    awards = {}
    for y in urls["years"]:
        html = get(y)
        if html:
            awards.update(award_map(html, y))
        time.sleep(0.35)
    print(f"awards mapped: {len(awards)}")

    jobs = ([(u, lambda u_, h, a=awards: parse_project(u_, h, a), "projects") for u in urls["projects"]] +
            [(u, parse_story, "stories") for u in urls["stories"]] +
            [(u, parse_generic, "pages") for u in urls["static"] + urls["years"]])
    for i, (url, fn, bucket) in enumerate(jobs, 1):
        html = get(url)
        if not html:
            out["errors"].append(url)
            continue
        try:
            out[bucket].append(fn(url, html))
        except Exception as e:
            print(f"  PARSE FAILED {url}: {e}", file=sys.stderr)
            out["errors"].append(url)
        if i % 20 == 0:
            print(f"  {i}/{len(jobs)}")
        time.sleep(0.35)
    json.dump(out, open(sys.argv[2], "w"), indent=1)
    imgs = sum(len(x["images"]) for b in ("projects", "stories", "pages") for x in out[b])
    print(f"projects {len(out['projects'])}  stories {len(out['stories'])}  "
          f"pages {len(out['pages'])}  images {imgs}  errors {len(out['errors'])}")

if __name__ == "__main__":
    main()
