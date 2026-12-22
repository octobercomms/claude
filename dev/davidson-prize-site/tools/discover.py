#!/usr/bin/env python3
"""Find every content URL on thedavidsonprize.com worth migrating.

Starts from the results index and the stories index, because those two pages
between them link to every project and every story. Does not guess URLs: a
page is only visited because another page linked to it.
"""
import json, re, sys, time, urllib.request, urllib.parse
from bs4 import BeautifulSoup

BASE = "https://www.thedavidsonprize.com"
UA = {"User-Agent": "Mozilla/5.0 (compatible; SiteMigration/1.0)"}

def get(url, tries=3):
    for n in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=45) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:
            if n == tries - 1:
                print(f"  FAILED {url}: {e}", file=sys.stderr)
                return None
            time.sleep(2 * (n + 1))

def abs_url(href, page_url):
    """Resolve a link. The site mixes absolute apex links with relative ones
    that have no leading slash, so urljoin against the page URL is the only
    thing that gets both right."""
    u = urllib.parse.urljoin(page_url, href)
    # Normalise apex to www so one page is not fetched twice under two names.
    return u.replace("https://thedavidsonprize.com", BASE)

def links(html, page_url, pattern):
    soup = BeautifulSoup(html, "lxml")
    out = []
    for a in soup.find_all("a", href=True):
        u = abs_url(a["href"], page_url)
        if u.startswith(BASE) and re.search(pattern, u):
            out.append(u.split("#")[0].rstrip("/"))
    return sorted(set(out))

def main():
    found = {"years": [], "projects": [], "stories": [], "static": []}

    # The results index links to one page per year.
    idx = get(f"{BASE}/results")
    if not idx:
        sys.exit("results index unreachable")
    found["years"] = links(idx, f"{BASE}/results", r"/results/\d{4}")
    print(f"years: {len(found['years'])}")

    # Each year page links to every project for that year.
    for y in found["years"]:
        html = get(y)
        if not html:
            continue
        p = links(html, y, r"/awards/\d{4}/.+")
        found["projects"] += p
        print(f"  {y.split('/')[-1]}: {len(p)} projects")
        time.sleep(0.5)
    found["projects"] = sorted(set(found["projects"]))

    # The stories index lists every story.
    sidx = get(f"{BASE}/stories")
    if sidx:
        found["stories"] = links(sidx, f"{BASE}/stories", r"/stories/.+")
    print(f"stories: {len(found['stories'])}")

    found["static"] = [f"{BASE}{p}" for p in
                       ["/", "/the-prize", "/results", "/stories", "/faq",
                        "/about-alan", "/privacy-policy", "/terms-and-conditions"]]

    total = sum(len(v) for v in found.values())
    print(f"TOTAL {total} urls")
    json.dump(found, open(sys.argv[1], "w"), indent=1)

if __name__ == "__main__":
    main()
