=== October Marketing Platform ===
Contributors: octobercomms
Requires at least: 6.0
Tested up to: 6.7
Requires PHP: 8.3
Stable tag: 1.11.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

The October Marketing Platform on your site: a modular plugin whose capabilities you switch on as needed — starting with Blog Autopilot. Runs standalone with your own Claude key, or connect to the platform for central oversight.

== Description ==

October Marketing Intelligence links your store to the October platform. Instead of
the platform polling your WooCommerce/WordPress REST API (which web application
firewalls such as Cloudflare or Sucuri routinely challenge), **your site initiates
every connection**. Server-initiated outbound HTTPS is never WAF-challenged, so the
data flows reliably.

Once paired with a one-time token, the plugin pushes:

* Orders placed, updated and refunded
* Customers created and updated
* Products created, updated and deleted
* Inventory changes
* Posts and pages published or updated
* Yoast / Rank Math SEO scores on save
* Gravity Forms and Contact Form 7 submissions

Every payload is JSON, signed with HMAC-SHA256 over the body and sent with the
client identifier and a timestamp, so the platform can verify authenticity and
reject replays.

The platform can also send a draft back: a single, narrowly-scoped REST route
creates a WordPress *draft* (never a live post) for you to review.

Built by October.

== Installation ==

1. Install and activate the plugin.
2. Go to **Tools → October Marketing Intelligence**.
3. Paste the 24-character pairing token from your October dashboard and click
   **Connect**.
4. (Optional) Add a GitHub update token so the plugin can update itself.

== Changelog ==

= 1.11.0 =
* Fixed Blog Autopilot throwing away a finished article. The model returns the post inside a JSON wrapper and lays the HTML out with real line breaks, which JSON does not allow inside a value, so a complete 1,400-word article was rejected and billed for. Those replies are now repaired and read. A reply that is genuinely ambiguous is still refused rather than guessed at, because guessing publishes a post that stops mid-sentence.
* Fixed a failed run burning a topic. The content plan marks a topic as taken before the article exists, so a run that then failed left the plan reading "Written" over a post that was never created, and that topic could never come round again. It now goes back in the queue.
* The content plan tops itself up. When it ran out, posts kept being written but stopped following the plan, with nothing to say so.
* Engine status now says whether autopilot is on or off. It is off until you switch it on, and the switch is at the foot of the content brief; the panel said "Ready" either way.
* When a reply cannot be read, the error names the character it went wrong at and shows the text around it, instead of "Syntax error" over ten thousand characters.
* Blog Autopilot uses the width of the screen: what the engine knows on the left, the controls on the right, one column on narrower screens.

= 1.10.2 =
* Blog Autopilot's Engine status said the draft-and-publish pipeline was still to come. It has been there all along: each run takes the next topic from your content plan, writes the article, creates the post and attaches a hero image. The panel now says what actually happens, whether posts are saved as drafts or published, and when the next scheduled run is.

= 1.10.1 =
* Fixed Blog Autopilot failing to learn a company profile. The step asked the model for a limited number of tokens, the model spent them reasoning before it wrote anything, and the half-finished reply was reported as an unreadable profile. All three Blog Autopilot steps now allow room for both.
* Fixed the blog writer being rejected outright by the model API. It sent a creative-temperature setting the drafting model does not accept; the article voice is set in the prompt instead.
* When a reply cannot be read, the error now says which fault it was: cut off part-way, or complete but not valid JSON. It reports the length and the model's own stop reason rather than quoting the first 180 characters as though that explained anything.

= 1.10.0 =
* New Answers capability: a separate post type for programmatic pages, with Sector and Question type taxonomies and their own archives, so a large generated set does not bury the blog. Off by default; switch it on under Capabilities.

= 1.9.0 =
* The platform can now publish straight to this site, if this site allows it. Off by default: while it is off, anything October sends arrives as a draft whatever October asks for. The switch is in Settings, under Publishing, and only appears in integrated mode.

= 1.8.3 =
* Report the site's PHP and WordPress versions to the platform on every signed
  push, so October can see which sites run a PHP that no longer receives
  security fixes. Prompted by CVE-2026-109618 and CVE-2026-109619, two
  unauthenticated RCEs in PHP published on 21 October 2026 with exploits
  demonstrated through WordPress, when the only way to tell which sites were
  exposed was to ask each one.
* Requires PHP 8.3 or later. The previous minimum, 7.4, is end of life and
  cannot receive that fix at all.

= 1.0.0 =
* First release. Outbound, firewall-friendly connection to the October Marketing
  Intelligence platform: one-time token pairing; HMAC-signed pushes for orders,
  customers, products, inventory, content, SEO scores and form submissions; an
  inbound draft-publish route; an activity log of the last 50 outbound calls; and
  a built-in one-click self-updater.
