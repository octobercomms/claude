"""Pull the standing pages off the live site.

The projects and stories were scraped from their listings, but the handful of
pages that sit outside those listings (the brief, the FAQ, the biography and
the two policies) were never collected, so the rebuild had no privacy policy,
no terms and no FAQ at all while every footer went on linking to them.

Only the prose is taken. page.php already draws the heading and the two-column
frame, so storing the live wrapper markup here would nest one inside another;
what goes in the database is the content a person would type into the editor.
"""

from __future__ import annotations

import json
import re
import sys
import urllib.request
from html import unescape
from pathlib import Path

BASE = "https://www.thedavidsonprize.com"

# Titles are set here because every page on the live site has the same h1,
# "The Davidson Prize", and its <title> is that name followed by the real one.
PAGES = {
    "the-prize": "The Prize",
    "faq": "FAQ",
    "about-alan": "About Alan",
    "privacy-policy": "Privacy Policy",
    "terms-and-conditions": "Terms & Conditions",
}

KEEP = {"p", "h2", "h3", "h4", "ul", "ol", "li", "a", "strong", "em", "br", "blockquote"}


def fetch(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "Davidson Prize rebuild"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "replace")


def strip_attrs(html: str) -> str:
    """Drop every attribute but an anchor's href: the classes belong to the
    live site's own layout and mean nothing inside the editor."""
    def one(m: re.Match[str]) -> str:
        tag, attrs = m.group(1).lower(), m.group(2)
        if tag not in KEEP:
            return ""
        if tag == "a":
            href = re.search(r'href="([^"]*)"', attrs)
            if href:
                target = href.group(1)
                if target.startswith("/"):
                    target = BASE + target
                return f'<a href="{target}">'
            return "<a>"
        return f"<{tag}>"

    html = re.sub(r"</([a-zA-Z0-9]+)[^>]*>", lambda m: f"</{m.group(1).lower()}>" if m.group(1).lower() in KEEP else "", html)
    return re.sub(r"<([a-zA-Z0-9]+)([^>]*)>", one, html)


def extract(slug: str) -> dict:
    html = fetch(f"{BASE}/{slug}")
    html = re.sub(r"<(script|style|noscript)\b.*?</\1>", "", html, flags=re.S | re.I)
    main = re.search(r"<main\b[^>]*>(.*?)</main>", html, re.S | re.I)
    body = main.group(1) if main else ""

    images = [u if u.startswith("http") else BASE + u
              for u in re.findall(r'<img[^>]+src="([^"]+)"', body)]

    # A section's heading is its txt-large block and its prose is the txt-medium
    # beside it; promoting the heading to an h2 keeps one h1 on the page.
    out: list[str] = []
    for sec in re.split(r"(?=<section|<div class=\"columns)", body):
        head = re.search(r'class="[^"]*txt-large[^"]*"[^>]*>(.*?)</', sec, re.S)
        if head:
            text = unescape(re.sub(r"<[^>]+>", " ", head.group(1)))
            text = " ".join(text.split())
            # page.php prints the title as the h1, so a heading that only
            # repeats it would say the same thing twice.
            def key(value: str) -> str:
                return value.lower().replace("&", "and").replace(" ", "")

            same = key(text) in {"thedavidsonprize", key(PAGES[slug])}
            if text and not same:
                out.append(f"<h2>{text}</h2>")
        for med in re.findall(r'class="[^"]*txt-medium[^"]*"[^>]*>(.*?)(?=<div class="|<section|$)', sec, re.S):
            cleaned = strip_attrs(med).strip()
            cleaned = re.sub(r"(\s|<br>|&nbsp;)+", " ", cleaned).strip()
            if len(re.sub(r"<[^>]+>", "", cleaned).strip()) > 20:
                out.append(cleaned)

    return {"slug": slug, "title": PAGES[slug], "url": f"{BASE}/{slug}",
            "html": "\n\n".join(out), "images": images}


def main() -> int:
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("content/pages.json")
    pages = []
    for slug in PAGES:
        page = extract(slug)
        words = len(re.sub(r"<[^>]+>", " ", page["html"]).split())
        print(f"  {slug:24} {words:5} words  {len(page['images'])} images")
        pages.append(page)
    target.write_text(json.dumps(pages, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {target} ({target.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
