#!/usr/bin/env python3
"""Pull each year's own details out of the live site.

    python3 -I tools/extract-years.py <captures-dir> years.json

The project scrape (extract.py) takes the projects. This takes what belongs
to the year itself and nothing else was reading: the theme, its statement,
the jury with their photographs, the prize money, the key dates and the
creative partner. Without it a year page renders its shell and the home page
falls back to placeholder copy.

Two sources, because the site splits them:

  results/<year>   the theme statement and the jury, per year
  the-prize        the current year's key dates, prize money, creative
                   partner, and which judge chairs. None of that is on the
                   year pages at all.
"""

import json
import re
import sys
from pathlib import Path

from bs4 import BeautifulSoup

YEARS = [2021, 2022, 2023, 2024, 2025, 2026]


def clean(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def theme_title(statement: str) -> str:
    """The theme is written two ways across the six years.

    2021 to 2024 quote it, with the quote marks differing by year:
        the theme of the 2021 Davidson Prize was 'Home/Work - A New Future'
    2025 and 2026 run it on after a colon, unquoted:
        The theme of The Davidson Prize 2026 was: Changing the Game: ...

    The unquoted form ends at a full stop, but a title can hold one that is
    not the end of the sentence: 2025's "build 1.5m homes" would cut to
    "build 1", so a stop between two digits does not count. The title's own
    colon is why the capture starts at "was:" and not at the first colon.
    """
    quoted = re.search(r"[‘'\"“]([^’'\"”]{6,110})[’'\"”]", statement)
    if quoted:
        return clean(quoted.group(1))

    unquoted = re.search(r"\bwas:\s*(.+?)(?<!\d)\.(?!\d)", statement)
    if unquoted:
        return clean(unquoted.group(1))

    return ""


CHAIR = re.compile(r"\s*\(?\bchair\b\)?", re.I)
ADVISOR = re.compile(r"^(?:expert\s+)?advis[eo]r\s*[-–—:]\s*(.+)$", re.I)


def judges(soup) -> list:
    """The jury, and which of them chairs it.

    Four years mark the chair four different ways, so each is checked:

      2023  inside the name span, after the post-nominals:
            "Sadie Morgan OBE, ... HON FRIBA (Chair)"
      2024  nowhere on the judge at all, only in prose further up the page:
            "Amandeep Singh Kalra, Chair of the jury, awarded ..."
      2026  nowhere on this page: only on the-prize, merged in later
      2021, 2022, 2025  not marked anywhere

    Post-nominals stay on the name, because that is how the site presents
    these people and dropping them would lose what they were given.
    """
    out = []
    for block in soup.select(".entry__judge"):
        name = clean(block.select_one(".entry__judge-name").get_text()) if block.select_one(".entry__judge-name") else ""
        role = clean(block.select_one(".entry__judge-role").get_text()) if block.select_one(".entry__judge-role") else ""
        is_chair = bool(CHAIR.search(name) or CHAIR.search(role))
        name = clean(CHAIR.sub("", name)) if CHAIR.search(name) else name

        # An expert advisor sits in the same list as the jury, told apart
        # only by a prefix typed into the name: "Expert Advisor - Dinah
        # Bornat". They do not judge, so the prefix comes off the name and
        # becomes a flag rather than being left to read as part of it.
        advisor = ADVISOR.match(name)
        if advisor:
            name = clean(advisor.group(1))
        company_el = block.select_one(".entry__judge-company")
        practice = clean(company_el.get_text()) if company_el else ""
        link = company_el.find("a") if company_el else None
        img = block.find("img")
        if not name:
            continue
        out.append({
            "name": name,
            "role": clean(CHAIR.sub("", role)) if CHAIR.search(role) else role,
            "chair": is_chair,
            "advisor": bool(advisor),
            "practice": practice,
            "url": link.get("href", "") if link else "",
            "photo": img.get("src", "") if img else "",
        })
    return out


def year_page(path: Path, year: int) -> dict:
    soup = BeautifulSoup(path.read_text(encoding="utf-8"), "lxml")

    statement = ""
    for section in soup.select("section.columns"):
        text = clean(section.get_text(" ", strip=True))
        if re.match(rf"^{year}\s*RESULTS\b", text, re.I):
            statement = clean(re.sub(rf"^{year}\s*RESULTS\s*", "", text, flags=re.I))
            break

    panel = judges(soup)

    # 2024 names its chair only in prose, in the commendation paragraph.
    # Uppercase headings such as "CHAIR'S HIGHLY COMMENDED" do not match,
    # because a name needs lowercase after each initial.
    if not any(j["chair"] for j in panel):
        page = clean(soup.get_text(" ", strip=True))
        named = re.search(r"([A-Z][a-z'’-]+(?: [A-Z][a-z'’-]+){1,3}),\s*Chair\b", page)
        if named:
            for judge in panel:
                if judge["name"].startswith(named.group(1)):
                    judge["chair"] = True

    return {
        "year": year,
        "theme_title": theme_title(statement),
        "theme_statement": statement,
        "judges": panel,
    }


def prize_page(path: Path) -> dict:
    """The current year's detail, which lives nowhere else."""
    soup = BeautifulSoup(path.read_text(encoding="utf-8"), "lxml")
    out = {"chairs": [], "key_dates": [], "creative_partner": {}, "prizes": {}}

    # The heading and its body are separate columns of one section, so the
    # heading's own wrapper holds nothing but the heading. Walking out to
    # the section is what picks up the text.
    sections = {}
    for heading in soup.find_all(re.compile(r"^h[1-3]$")):
        name = clean(heading.get_text()).upper()
        section = heading.find_parent("section")
        if not section:
            continue
        body = clean(section.get_text(" ", strip=True))
        if body.upper().startswith(name):
            body = clean(body[len(name):])
        sections[name] = body

    full = clean(soup.select_one("main").get_text(" ", strip=True)) if soup.select_one("main") else ""

    # Who chairs. Written in prose as "Name, Role of Practice (Chair)".
    #
    # The name has to be the one nearest the marker and has to look like a
    # name: an earlier attempt matched "JUDGING AND JUDGES", the heading
    # sixty characters upstream, because capitals alone do not distinguish a
    # person from a heading. Lowercase after each initial does, and the
    # comma after the name is what ends it.
    for marker in re.finditer(r"\(Chair\)", full):
        before = full[max(0, marker.start() - 170):marker.start()]
        names = re.findall(r"([A-Z][a-z'’-]+(?: [A-Z][a-z'’-]+){1,3}),", before)
        if names:
            out["chairs"].append(clean(names[-1]))

    # Prize money. Stated per role rather than as one figure.
    winner = re.search(r"winner (?:of the |receives a prize of )?£([\d,]+)", full, re.I)
    finalist = re.search(r"finalist teams? (?:will each )?receive[sd]? (?:an honorarium of )?£([\d,]+)", full, re.I)
    # "annual" is required. Without it this matched "the £10,000 Davidson
    # Prize will be announced", which is the winner's share and not the
    # prize's total, and 2026 came out as a £10,000 prize.
    total = re.search(r"£([\d,]+) annual Davidson Prize", full, re.I)
    if winner:
        out["prizes"]["winner"] = "£" + winner.group(1)
    if finalist:
        out["prizes"]["finalist"] = "£" + finalist.group(1)
    if total:
        out["prizes"]["total"] = "£" + total.group(1)

    # Key dates. Kept as a label and the date as written, so the theme can
    # format the weekday itself: the live site prints "Thursday 02 March
    # 2026" on one page and "Monday 02 March 2026", which is right, on
    # another, because both weekdays are typed by hand.
    patterns = [
        ("Stage 1 deadline", r"until (?:\w+ )?(\d{1,2} \w+ \d{4}) to (?:work on|submit)"),
        ("Stage 2 deadline", r"Stage 2 submission deadline is ([\d:]+ \w+ on \d{1,2} \w+ \d{4})"),
        ("Winner announced", r"winner of the £[\d,]+ Davidson Prize will be announced in (\w+ \d{4})"),
        ("Stage 2 pitches", r"Stage 2 pitches will take place in ([\w/]+ \d{4})"),
    ]
    for label, pattern in patterns:
        found = re.search(pattern, full, re.I)
        if found:
            out["key_dates"].append({"label": label, "date": clean(found.group(1))})

    partner = re.search(r"partnering with leading visualisation studio ([A-Z][\w ]+?) who", full)
    if partner:
        out["creative_partner"] = {"name": clean(partner.group(1))}
        link = soup.select_one("a.hd-creative-partner")
        if link:
            out["creative_partner"]["url"] = link.get("href", "")

    out["process"] = sections.get("KEY DATES & PROCESS", "")
    out["entry_requirements"] = sections.get("ENTRY REQUIREMENTS", "")
    out["background"] = sections.get("BACKGROUND TO THE PRIZE", "")
    return out


def main() -> int:
    if len(sys.argv) < 3:
        print("usage: extract-years.py <captures-dir> <out.json>", file=sys.stderr)
        return 1

    captures = Path(sys.argv[1])
    years = []
    for year in YEARS:
        path = captures / f"results-{year}.html"
        if not path.is_file():
            print(f"  missing {path.name}", file=sys.stderr)
            continue
        years.append(year_page(path, year))

    prize = prize_page(captures / "the-prize.html") if (captures / "the-prize.html").is_file() else {}

    # The chair is a seat, not a person: Neil Emery won in 2025 and judged in
    # 2026, so the flag belongs on the year's entry and never on the name.
    current = max((y["year"] for y in years), default=0)
    for entry in years:
        if entry["year"] == current:
            for judge in entry["judges"]:
                if judge["name"] in prize.get("chairs", []):
                    judge["chair"] = True
            entry["key_dates"] = prize.get("key_dates", [])
            entry["creative_partner"] = prize.get("creative_partner", {})
            entry["prizes"] = prize.get("prizes", {})
            entry["process"] = prize.get("process", "")
            entry["entry_requirements"] = prize.get("entry_requirements", "")

        # Every year states its own total in its theme statement.
        total = re.search(r"£([\d,]+)", entry["theme_statement"])
        if total:
            entry.setdefault("prizes", {}).setdefault("total", "£" + total.group(1))

    Path(sys.argv[2]).write_text(
        json.dumps({"years": years, "background": prize.get("background", "")}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    for entry in years:
        chairs = [j["name"] for j in entry["judges"] if j["chair"]]
        print(
            f"  {entry['year']}  theme={entry['theme_title'][:46]!r:50} "
            f"judges={len(entry['judges'])} chair={chairs or '-'} "
            f"dates={len(entry.get('key_dates', []))} prizes={entry.get('prizes', {})}"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
