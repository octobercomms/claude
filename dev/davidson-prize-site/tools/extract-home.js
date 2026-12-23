// Pulls the live homepage into structured JSON for the rebuild's front page.
// Run: node tools/extract-home.js <out.json>
const { chromium } = require('playwright');

const OUT = process.argv[2] || 'content/home.json';

const clean = s => (s || '').replace(/\s+/g, ' ').trim();

(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox'] });
  const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await p.route('**/*.{mp4,webm,mov}', r => r.abort());
  await p.goto('https://www.thedavidsonprize.com/', { waitUntil: 'load', timeout: 90000 });
  await p.waitForTimeout(2500);
  // let every lazy image swap in its real src
  const h = await p.evaluate(() => document.body.scrollHeight);
  for (let y = 0; y <= h; y += 400) { await p.evaluate(v => window.scrollTo(0, v), y); await p.waitForTimeout(120); }
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForTimeout(1500);

  const data = await p.evaluate(() => {
    const txt = e => e ? e.innerText.replace(/\s+/g, ' ').trim() : '';

    // Headings keep their line breaks. The live site writes them in by hand
    // ("Latest <br> Stories", "About the <br> Davidson <br> Prize"), and
    // without them the same words at the same width sit on fewer lines, which
    // changes the shape of every band they head.
    const heading = e => e
      ? e.innerText.split(/\n+/).map(l => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n')
      : '';

    // The newsletter heading says one thing above 767px and another below it,
    // through two sets of spans in the same element.
    const headingVariant = (e, drop) => {
      if (!e) { return ''; }
      const copy = e.cloneNode(true);
      copy.querySelectorAll(drop).forEach(n => n.remove());
      // The spans that are left still carry the class that hides them at this
      // width, and innerText skips what is not displayed, so the mobile
      // wording came back as "TO NEWSLETTER" with its own words missing.
      copy.querySelectorAll('.mobile-only, .desktop-only').forEach(n => {
        n.classList.remove('mobile-only', 'desktop-only');
      });
      document.body.appendChild(copy);
      const value = heading(copy);
      copy.remove();
      return value;
    };
    const paras = root => root ? [...root.querySelectorAll('p')].map(x => x.innerHTML.trim()).filter(Boolean) : [];
    const src = img => img ? (img.currentSrc || img.src || '') : '';

    const out = {};

    const hero = document.querySelector('section.header-intro');
    out.hero = { heading: txt(hero && hero.querySelector('h2')), video: (hero && hero.querySelector('video source') || {}).src || (hero && hero.querySelector('video') || {}).src || '' };

    const intro = document.querySelector('section.intro');
    out.intro = {
      paragraphs: paras(intro && intro.querySelector('.txt-medium')),
      button: intro && intro.querySelector('a.button') ? { text: txt(intro.querySelector('a.button')), href: intro.querySelector('a.button').href } : null
    };

    const awards = document.querySelector('section.slant--awards');
    const firstCol = awards && awards.querySelector('.columns');
    out.theme = {
      heading: heading(firstCol && firstCol.querySelector('h3')),
      button: firstCol && firstCol.querySelector('a.button') ? { text: txt(firstCol.querySelector('a.button')), href: firstCol.querySelector('a.button').href } : null,
      paragraphs: paras(firstCol && firstCol.querySelector('.txt-medium'))
    };

    const fig = awards && awards.querySelector('figure.fullscreen-image');
    out.heroImage = fig ? { src: src(fig.querySelector('img')), alt: (fig.querySelector('img') || {}).alt || '', caption: txt(fig.querySelector('figcaption')) } : null;

    const judgeWrap = awards ? [...awards.querySelectorAll('.columns')][1] : null;
    out.judgesHeading = heading(judgeWrap && judgeWrap.querySelector('h3'));
    // The profile is three optional parts, not a run of lines: some judges
    // have no role line at all, so splitting innerText mislabelled the
    // practice as the role.
    out.judges = [...(awards ? awards.querySelectorAll('.judge') : [])].map(j => {
      const prof = j.querySelector('.judge__profile');
      const link = prof && prof.querySelector('a.judge__company');
      const photo = prof && prof.querySelector('.judge__profile__img img');
      const sourceSet = prof && prof.querySelector('.judge__profile__img source');
      return {
        name: txt(prof && prof.querySelector('.judge__name')),
        role: txt(prof && prof.querySelector('.judge__role')),
        practice: link ? link.innerText.trim() : '',
        // Live leaves these href values empty, so the real URL comes from
        // years.json at import time rather than from here.
        url: link && link.getAttribute('href') ? link.href : '',
        photo: src(photo) || (sourceSet ? (sourceSet.getAttribute('data-srcset') || sourceSet.srcset || '') : ''),
        bio: paras(j.querySelector('.judge__bio'))
      };
    });

    const about = document.querySelector('section.slant--about');
    const aboutFig = about && about.querySelector('figure.fullscreen-image');
    const aboutCols = about && about.querySelector('.columns');
    out.about = about ? {
      image: aboutFig ? { src: src(aboutFig.querySelector('img')), alt: (aboutFig.querySelector('img') || {}).alt || '', caption: txt(aboutFig.querySelector('figcaption')) } : null,
      heading: heading(aboutCols && aboutCols.querySelector('h3')),
      button: aboutCols && aboutCols.querySelector('a.button') ? { text: txt(aboutCols.querySelector('a.button')), href: aboutCols.querySelector('a.button').href } : null,
      paragraphs: paras(aboutCols && aboutCols.querySelector('.txt-medium'))
    } : null;

    const foot = document.querySelector('footer');
    const newsHeading = foot ? foot.querySelector('h2.txt-large, h3.txt-large, h2, h3') : null;
    const field = foot ? foot.querySelector('input[type=email]') : null;
    const newsForm = foot ? foot.querySelector('form') : null;
    // Mailchimp's spam trap is a field a person never sees, so anything
    // arriving with it filled in is a bot. Its name is particular to the list,
    // which is why it is read off the page rather than written in.
    const trap = newsForm
      ? [...newsForm.querySelectorAll('input[type=text]')].map(i => i.name).filter(n => /^b_/.test(n))[0] || ''
      : '';
    out.newsletter = foot ? {
      heading: headingVariant(newsHeading, '.mobile-only') || heading(newsHeading),
      headingMobile: headingVariant(newsHeading, '.desktop-only'),
      blurb: txt(foot.querySelector('p')),
      placeholder: field ? (field.placeholder || '') : '',
      action: newsForm ? (newsForm.getAttribute('action') || '') : '',
      honeypot: trap,
      submit: txt(foot.querySelector('button, input[type=submit]')) || (foot.querySelector('input[type=submit]') || {}).value || ''
    } : null;

    const stories = document.querySelector('section.slant--stories');
    out.storiesHeading = heading(stories && stories.querySelector('h3'));
    out.storiesButton = stories && stories.querySelector('a.button') ? { text: txt(stories.querySelector('a.button')), href: stories.querySelector('a.button').href } : null;

    return out;
  });

  require('fs').writeFileSync(OUT, JSON.stringify(data, null, 1));
  console.log('wrote ' + OUT);
  console.log('  hero          ' + data.hero.heading.slice(0, 60));
  console.log('  intro         ' + data.intro.paragraphs.length + ' paragraphs, button: ' + (data.intro.button ? data.intro.button.text : 'none'));
  console.log('  theme         ' + data.theme.heading.slice(0, 50) + '  (' + data.theme.paragraphs.length + ' paragraphs)');
  console.log('  hero image    ' + (data.heroImage && data.heroImage.src ? data.heroImage.src.split('/').pop().slice(0, 50) : 'none'));
  data.judges.forEach(j => console.log('  judge         ' + j.name.padEnd(16) + ' ' + String(j.practice).padEnd(22) + ' bio ' + j.bio.join(' ').split(/\s+/).filter(Boolean).length + ' words'));
  console.log('  about         ' + (data.about ? data.about.heading + '  (' + data.about.paragraphs.length + ' paragraphs, image ' + (data.about.image && data.about.image.src ? 'yes' : 'no') + ')' : 'none'));
  console.log('  newsletter    ' + (data.newsletter ? data.newsletter.heading : 'none'));
  await b.close();
})();
