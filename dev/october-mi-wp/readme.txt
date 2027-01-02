=== Corbel+ ===
Contributors: octobercomms
Requires at least: 6.0
Tested up to: 6.7
Requires PHP: 8.3
Stable tag: 1.20.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Corbel+ on your site: a modular plugin whose capabilities you switch on as needed — starting with Blog Autopilot. Runs standalone with your own Claude key, or connect to the platform for central oversight.

== Description ==

Corbel links your store to the October platform. Instead of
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
2. Go to **Tools → Corbel**.
3. Paste the 24-character pairing token from your October dashboard and click
   **Connect**.
4. (Optional) Add a GitHub update token so the plugin can update itself.

== Changelog ==

= 1.20.0 =
* The plugin is called Corbel+, which is what the platform it pairs with is
  called. It read "October Marketing Platform" in the plugin list, "Corbel+" on
  its own settings page and "October Marketing" in the admin menu, so a site
  owner saw three names for one thing. The admin menu moved with it, and so did
  the alert text that tells you which menu to look under.
* The plugin folder, its main file, the october-mi text domain and the
  OCTOBERMI_ constants are unchanged, so this updates in place like any other
  release.

= 1.19.0 =
* The product is called Corbel. It was October Marketing Intelligence, then OMI; the name in the log prefix and in the plugin's own text now matches what the platform calls itself, so a site owner reading a log line and a site owner reading the dashboard see one name rather than three.
* The headers the plugin sends the platform are renamed to match: X-OMI-Client and X-OMI-Version become X-Corbel-Client and X-Corbel-Version. Nothing breaks on an older plugin. The platform reads both names and will keep doing so until every site has updated, because the platform deploys in one go and these plugins update one site at a time.
* No change to what the plugin does, what it sends, or when.

= 1.18.0 =
* Autopilot posts have been publishing with no picture. On a site using a key October manages, the plugin asks the platform to draw the hero image, the platform had no endpoint to answer with, and the call came back 404. The plugin read that as "not built yet", fell through to a Google image key the site does not hold, and published the post as it was. Nothing on the screen said a picture had been attempted; the only record was a line in the log.
* The platform draws it now. The art direction the writer produces for each article goes to October's image account, comes back as a landscape hero, and is sideloaded into the media library with alt text, the same as a generated one always was. The site's own media library is still searched first, so a real photograph that fits still wins over a generated one.
* The image is charged per attempt rather than per token, so it is checked against the monthly cap before it is drawn, never retried after a slow attempt, and refused outright when the month has room for the words but not the picture.
* "Spent this month" on the Blog Autopilot screen said $0.00 USD however many posts had been written. The figure it reads is fed by token counts, and a managed site never sees any: it posts the request and gets prose back. The platform performs those calls and logs every one, so it now reports the month-to-date total and the cap with each article and each image, and the screen shows that. Before the first report arrives it says Managed by October rather than inventing a zero.
* A figure from a month that is not the one on screen is never shown as this month's. The fault being fixed is a confident wrong number, and last month's total would be a second one.

= 1.17.0 =
* Autopilot stopped writing on 3 December and the reason was one pair of quotation marks. A 1,400-word article is several thousand characters of HTML inside a single JSON string, and the model has to escape every quote in it by hand. On 10 December it wrote the phrase the “people also search for” box into the body without escaping them, so the text value ended at character 2,612, the whole reply was rejected, and a post that had been written and paid for was thrown away. Autopilot writes weekly, so that one reply cost seven days of silence.
* The article request now carries a JSON Schema, so the API is responsible for returning a reply that parses rather than the model being asked to get thousands of characters of escaping right. The same fault cannot occur again.
* Where the schema cannot be used — an older platform build, a model that does not support it — the request is sent again without it and read the old way, so this is an improvement and never a new way to fail.
* One retry on an unreadable reply. A single bad reply used to cost a post and a week; it now costs one more call. Deliberately not retried when the reply was cut off by the token limit, because the same budget produces the same truncation.
* The error on the screen already named the character and quoted the text around it, which is how this was diagnosed in minutes rather than by guesswork. That part stays.

= 1.16.0 =
* The categories panel can be told no. It shipped yesterday with no way out at all: nothing empties a proposal except creating a category, so a site that does not use them would have had a full-width panel above the fold, a band telling it to set categories up first, and no main action anywhere on the screen, on every page load, for ever. That is a worse nag than the one 1.15.0 was careful to avoid on the other panel, and the card's own "Offered once" was a promise the code did not keep. "We do not use categories" now closes it for good.
* The gap panel no longer says posts "found no home" when they have one. Since the miss is recorded before the Category fallback is applied, a site with a fallback set has every one of those posts filed and visible, so the old wording was checkable and wrong. It now says they fitted none of your categories, and names where they went.
* And it stops telling you to set a fallback you have already set.
* When the question comes back after three months it says when you last dismissed it, because every post behind it was written since then.
* Switching autopilot on with categories still to make says so on the panel. The warning was only on the off state, which is the one moment it was already too late to be useful.
* "Not a gap" is now "Do not add one", which is the answer to the question actually being asked.
* Uninstall removes the alert state and the three category options. Reinstalling used to inherit a dismissal from the previous life and stay quiet for up to three months with no history to explain it.
* Shorter: the note under the create button was sixty words of reasoning that belongs in the code, and the Category help text explained a panel that is either on the screen explaining itself or not there at all.

= 1.15.0 =
* Categories are proposed when the blog is set up, and the proposal comes from the content plan itself. A new site has no categories, so every post landed under Uncategorized however well the writer chose one. The plan already organises topics into three or four pillars; those pillars are the categories, and the screen now offers them with a button that creates them.
* Offered only to a site that has no categories of its own. An established site keeps the scheme it has. A proposal engine pointed at a working taxonomy finds something to suggest every time it runs, somebody approves one in a hurry, and a year later the archive holds eleven categories with two posts each.
* On a site that does have a scheme, a missing category has to prove itself. A post that was written, was offered every category the site has and matched none of them is recorded. After four of those the screen names the posts and offers one category, drawn from the pillar most of them were planned under. Nothing is guessed: a model asked which categories a site is missing will answer whether or not anything is missing.
* Creating one is still a click somebody makes. Names are editable first, nothing runs on a schedule, and creating a category clears the record rather than leaving the screen asking for what it has just been given.
* A post on a site with no categories is not counted as a miss. There was nothing to choose from, so it is evidence of a site at setup rather than of a gap.
* The record is kept whether or not the Category fallback caught the post. It used to be written only after the fallback had been tried, so every site that followed the brief's own advice and set one was silently exempt, and those are exactly the established sites the gap was written for.
* "Not a gap" holds the question for three months. Clearing the record alone was not an answer, because it rebuilds itself from the next four posts, so a site filing unmatched posts under a general category on purpose would have been asked the same thing monthly.
* While categories are still to be made, "Turn autopilot on" is no longer the loudest button on the screen, and the line beside it says to set the categories up first. Switching on writes the first post within a couple of minutes, so on a site with no categories the one thing it guaranteed was another article in Uncategorized.

= 1.14.0 =
* The first post is written straight away. Switching autopilot on used to schedule the first run a full cadence out, so a weekly site produced nothing for seven days and a monthly one nothing for thirty. You switch it on to find out whether it works, and silence is indistinguishable from broken. Worse, it was the worst week to be unsure: the stop alert needs two cadence periods before it says anything, so a first activation that genuinely failed stayed quiet for a fortnight. The first post now lands within a couple of minutes and the cadence runs from there.
* Only on a site that has never produced a post, and only once. Saving the brief does not re-trigger it, and a post you wrote yourself with "Write one now" counts, because somebody who has seen what it produces does not need the demonstration.
* The panel says the first post is being written rather than printing a date for it. "Due ~ Thu 4 Dec", shown while the post is being written, is how a working system reads as a wait. "Next post" reads Now.
* Posts are filed under a category. Nothing did this before: every generated post landed on WordPress's default term, so the archive filled with Uncategorized while the posts themselves were correctly tagged. The writer now picks whichever of your existing categories fits the article, from the list your site already has.
* It never creates a category. A name that matches nothing falls through to the Category setting in the brief, and if that is unset, to WordPress. An autopilot that invents taxonomy weekly is a mess that compounds and that nobody is watching for.
* A paired site can generate hero images again. The plugin asked the platform, which has no image endpoint yet, took the 404 as "no image" and stopped there, so a connected site could never generate one and nothing said so. It now falls back to the site's own Gemini key, which is what that setting was for.
* A post that ends up with no featured image writes a line to the log saying why, naming whether the site is paired and whether an image key is set. It used to fail silently, and the only evidence was the post.

= 1.13.1 =
* It also watches the outcome, not only the mechanism. Two cadence periods with nothing published sends an email naming that, whatever the machinery says about itself. A fault that lasts therefore produces two emails and then stops: what broke, and later what it cost in posts.
* Lateness scales with how often you publish. Three days of nothing is a stop for a weekly site and nothing at all for a monthly one, so the threshold is three days or half the cadence, whichever is longer.
* The emails say what happened rather than how it is wired. No cron vocabulary. Each one names the site, how long it has been down, how many posts that works out to, the date of the last post and whether it is live or still waiting for review, and the one thing to do about it.
* Switching autopilot off after an alert no longer sends an all-clear saying it is writing again. It is not writing. The alert simply closes.
* Nor does anything else that is not writing. A per-hour limit, a run that is late but not late enough, and a "Write one now" that failed all used to read as health: fail on the schedule, press "Write one now" to see whether it is really broken, watch that fail too, and the next check congratulated you on being back up. The all-clear now waits for a state that is actually producing posts, and an unfamiliar state never clears an open alarm.
* The Autopilot panel carries the alert in every state, not only while it is running: where a stop email would go, whether one has already gone, or why one is not coming. Three stopped states are never emailed about on purpose, and the panel now says which and why instead of promising an email that will not arrive.
* With the alert switched off, the warning on the panel switches it on in one click rather than sending you to a form field below the fold. The button sits in the warning itself, says what pressing it does, and carries a link for anybody wanting a different address from the site admin's.
* "You do not need to do anything" is only printed when it is true: the alert on, and posts publishing themselves. If posts wait as drafts, somebody does.

= 1.13.0 =
* Blog Autopilot emails you if it stops. The point of autopilot is that you stop checking it, and a system nobody checks can fail silently for a year: the cost cap fills, an API key is rotated, a caching plugin wipes the WordPress scheduled tasks, and the screen reports it perfectly to nobody. One email now goes out when it stops writing, and one line when it starts again.
* It stays quiet about everything else. Switching autopilot off yourself is not a fault. Nor is a site that was never set up. A run that slips by a day is how WordPress scheduled tasks work, so lateness is only reported after three days of nothing. The per-hour limit on manual generation clears itself within the hour. A "Write one now" that failed in front of you is not emailed about either, only a failed scheduled run. An alert that cries wolf is worse than none.
* A stop is confirmed before it is reported, and reported once. The cause has to still be there on a second check, at least six hours later, so a deploy or a key swapped and swapped back passes without an email. A cost cap that stays full for the rest of the month sends one email, not sixty.
* The watchdog keeps its own schedule, separate from the autopilot's, plus an hourly check whenever somebody opens wp-admin. A check running on the autopilot's own schedule could never report that schedule having stopped, which is the most common way this breaks.
* The Autopilot panel says where the alert goes. With the alert switched off it says so instead, and stops claiming you do not need to do anything, because in that case you do.
* Set the address in the content brief under "If it stops". Left empty it goes to the site's admin email.

= 1.12.0 =
* Blog Autopilot now tells you what is actually going to happen. The old status read the autopilot checkbox and the next scheduled time and said "Autopilot is on. Next run in 6 days" whatever the engine was doing. The scheduled run is skipped, silently, when the monthly cost cap is reached, when the capability is switched off in Settings, or when the site has never been learned; a site that hit its cap in January showed a confident green status all year and published nothing. The status is now worked out from the same checks the scheduler itself makes, so the two cannot disagree.
* "Next run in 3 weeks" also meant three weeks LATE. WordPress reports the gap between two times without saying which came first, so an overdue run read exactly like an upcoming one. Late runs are now named as late.
* Saving the content brief no longer moves your next post. It used to push the next run a full cadence from the moment you saved, so correcting a typo in your tone of voice silently cost you a week, and editing the brief weekly on a weekly cadence meant nothing was ever written. Only changing how often you publish reschedules now.
* The content plan says when each topic is due, and a written topic links to the post it became, with its live status. Dates are marked as estimates, because WordPress runs scheduled tasks when somebody visits the site.
* The plan and the editorial queue are one Schedule: what is coming, a line for today, then what exists. One set of words covers the whole life of a topic, from Planned to Published. "Written" is gone: a topic was marked written the moment it was handed to the writer, before any article existed.
* A topic left stranded by a failed run can be put back in the queue on its own, instead of clearing the whole plan.
* "Clear plan" deleted the record of every post autopilot had produced along with the unwritten topics. It now clears unwritten topics only.
* The autopilot switch sits on the Autopilot panel, next to the sentence describing what it does, rather than as the last row of a settings form a screen away.
* Setup is a numbered checklist that ticks itself off. The order was already required by the code; nothing on the screen said so.
* A long plan scrolls inside its own panel instead of pushing the page down.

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
