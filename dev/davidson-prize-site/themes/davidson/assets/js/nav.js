/**
 * The behaviour the design depends on.
 *
 * The live site ships a 2.4 MB vendor bundle; these are the parts of it the
 * CSS actually reacts to. Without them the homepage logo stays at opacity 0,
 * the navigation never expands and nothing in a .reveal block ever appears,
 * because every one of those rules is keyed to a class that JavaScript adds.
 *
 *   no-touchevents          on <html>, gates every :hover rule
 *   is-scrolling            on <body> once the page has moved
 *   active-section-*        on <body>, colours the header per section
 *   nav-is-hovered          on <body> while the header is hovered
 *   reveal--ed              on each .reveal as it comes into view
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var body = document.body;

  // Hover rules apply to pointers that can actually hover. A touch screen
  // reporting a hover leaves menus stuck open after a tap.
  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    root.classList.add('no-touchevents');
  }

  // ----------------------------------------------------- fixed header offset

  // The header is fixed, so main needs an offset the size of the header. It
  // changes with the viewport and with how the logo wraps, so measure it
  // rather than hard-coding a number that is wrong at some width.
  var headerEl = document.querySelector('.header');
  function setHeaderHeight() {
    if (headerEl) {
      root.style.setProperty('--header-height', headerEl.offsetHeight + 'px');
    }
  }
  setHeaderHeight();
  window.addEventListener('resize', setHeaderHeight, { passive: true });
  if (document.fonts && document.fonts.ready) {
    // The face changes the header's height once it has loaded.
    document.fonts.ready.then(setHeaderHeight);
  }

  // Watching the header covers every reason its height changes, which is what
  // the two calls above were each guessing at. They are not enough on their
  // own: once the face is cached, fonts.ready resolves before the menu has
  // laid out, so the measurement came back 82px on a visit where it was 200px
  // on the first. The page below then got an offset too small for the header
  // above it and its heading sat behind the header, on whichever visits lost
  // that race.
  if (window.ResizeObserver && headerEl) {
    new ResizeObserver(setHeaderHeight).observe(headerEl);
  }

  // --------------------------------------------------------------- scrolling

  var scrolled = false;
  function onScroll() {
    var past = window.scrollY > 10;
    if (past !== scrolled) {
      scrolled = past;
      body.classList.toggle('is-scrolling', past);
    }
  }
  window.addEventListener('scroll', onScroll, { passive: true });

  // ------------------------------------------------- the header's colour
  //
  // Three states on the home page, matching the live site measured at 1440px:
  //
  //   at the very top      no class        transparent
  //   once the page moves  .home-scroll    amber #fdc843
  //   hero behind the head .background-inherit   the colour of the band
  //
  // The switch to the third happens when the top section has risen far enough
  // that its bottom edge meets the bottom of the header, which on live is
  // scrollY 700: a 900px viewport, a 200px header and a full-height hero.
  // Measuring it rather than hard-coding 700 keeps it right on a page whose
  // hero is a different height, and on any other viewport.
  if (headerEl && body.classList.contains('home')) {
    var top = document.querySelector('.header-intro');

    var stageHeader = function () {
      var moved = window.scrollY > 10;
      var cleared = top
        ? top.getBoundingClientRect().bottom <= headerEl.offsetHeight
        : moved;

      headerEl.classList.toggle('home-scroll', moved && !cleared);
      headerEl.classList.toggle('background-inherit', cleared);
    };

    stageHeader();
    window.addEventListener('scroll', stageHeader, { passive: true });
    window.addEventListener('resize', stageHeader, { passive: true });
  }
  onScroll();

  // ---------------------------------------------------------- active section

  var sections = [
    ['.slant--awards', 'active-section-awards'],
    ['.slant--stories', 'active-section-stories'],
    ['.slant--about', 'active-section-about']
  ].map(function (pair) {
    return { el: document.querySelector(pair[0]), cls: pair[1] };
  }).filter(function (s) { return s.el; });

  if (sections.length && 'IntersectionObserver' in window) {
    // The class for the band on screen is set and the others cleared, so the
    // last band entered keeps the header its colour even once it has gone by.
    // Clearing it instead dropped the header back to the page's default teal
    // over the footer, where the live site stays on the About band's amber:
    // the stylesheet names rules for awards, stories and about only, and the
    // footer has none of its own.
    var sectionObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) {
          return;
        }

        var match = sections.filter(function (s) { return s.el === entry.target; })[0];
        if (!match) {
          return;
        }

        sections.forEach(function (s) {
          body.classList.toggle(s.cls, s === match);
        });
      });
    }, { rootMargin: '-50% 0px -50% 0px' });

    sections.forEach(function (s) { sectionObserver.observe(s.el); });
  }

  // -------------------------------------------------------------- newsletter

  // With no Mailchimp list set the form has nowhere to post, so say so rather
  // than reload the page and look as though the address was taken.
  Array.prototype.forEach.call(document.querySelectorAll('form[data-unconfigured]'), function (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var msg = form.querySelector('.form__message');
      if (msg) { msg.hidden = false; }
    });
  });

  // ------------------------------------------------------------------ judges

  // Below 768px a judge's photograph and biography are hidden and the chevron
  // opens them. Above it both are shown and the control is hidden, so this
  // listener simply never has anything to act on there.
  Array.prototype.forEach.call(document.querySelectorAll('.judge__toggle'), function (btn) {
    btn.addEventListener('click', function () {
      var judge = btn.closest('.judge');
      if (!judge) { return; }
      var open = judge.classList.toggle('is-open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  });

  // ------------------------------------------------------------------- slant

  // The angled dividers between the coloured bands. Each .slant draws a
  // half-height pseudo-element behind itself, skewed a few degrees, and the
  // stylesheet gives `is-active` a steeper angle with a 0.8s eased transition
  // on the transform. Nothing was adding that class, so the dividers sat at
  // their resting angle and the footer stayed flat at 0deg instead of tilting
  // to 12deg.
  //
  // Measured on the live site: it fires when the section's top reaches 82% of
  // the viewport height, and once on it stays on, including when you scroll
  // back to the top. Hence -18% at the bottom and unobserving on the way out.
  var slants = document.querySelectorAll('.slant');
  if (slants.length) {
    if (!('IntersectionObserver' in window)) {
      Array.prototype.forEach.call(slants, function (el) {
        el.classList.add('is-active');
      });
    } else {
      var slantObserver = new IntersectionObserver(function (entries, observer) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-active');
            observer.unobserve(entry.target);
          }
        });
      }, { rootMargin: '0px 0px -18% 0px' });

      Array.prototype.forEach.call(slants, function (el) {
        slantObserver.observe(el);
      });
    }
  }

  // ------------------------------------------------------------------ hero
  // A full-screen film starts playing the moment the page opens. Someone who
  // has asked their system for less motion has asked for exactly this not to
  // happen, so it is paused and wound back, and the controls are shown so it
  // can still be watched on purpose. The rest of the theme already honours
  // that setting in CSS; a video needs asking in script, because the autoplay
  // attribute does not read it.
  var heroVideo = document.querySelector('.header-intro video');
  if (heroVideo && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    heroVideo.autoplay = false;
    heroVideo.controls = true;
    heroVideo.removeAttribute('aria-hidden');
    heroVideo.pause();

    // pause() before the file has its first frame is undone by the browser
    // starting playback, so it is asked again once there is something to show.
    heroVideo.addEventListener('loadeddata', function () {
      heroVideo.pause();
      heroVideo.currentTime = 0;
    }, { once: true });
  }

  // ------------------------------------------------------------------ reveal

  var reveals = document.querySelectorAll('.reveal');
  if (reveals.length) {
    if (!('IntersectionObserver' in window)) {
      // No observer, so show everything rather than hide it for good.
      Array.prototype.forEach.call(reveals, function (el) {
        el.classList.add('reveal--ed');
      });
    } else {
      var revealObserver = new IntersectionObserver(function (entries, observer) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('reveal--ed');
            observer.unobserve(entry.target);
          }
        });
      }, { rootMargin: '0px 0px -10% 0px' });

      Array.prototype.forEach.call(reveals, function (el) {
        revealObserver.observe(el);
      });
    }
  }

  // ------------------------------------------------------------- navigation

  // Only where there is a real pointer. Bound unguarded, a phone fired a
  // synthetic mouseenter at first paint and the body kept nav-is-hovered for
  // the rest of the visit, a state the live site never enters. The class
  // suppresses the rules that colour the header per band, so it also left the
  // header the wrong colour.
  var header = document.querySelector('.header');
  if (header && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    header.addEventListener('mouseenter', function () {
      body.classList.add('nav-is-hovered');
    });
    header.addEventListener('mouseleave', function () {
      body.classList.remove('nav-is-hovered');
    });
  }

  var toggle = document.querySelector('.header__menu-icon-wrapper');
  var nav = document.querySelector('.nav');
  if (toggle && nav) {
    toggle.setAttribute('aria-expanded', 'false');

    // menu-is-open is the stylesheet's own name for this state, and the only
    // one it reads:
    //
    //     .menu-is-open .nav { clip-path: inset(0 0 0 0); pointer-events: all }
    //     .menu-is-open .header__menu-icon-wrapper svg { transform: rotate(45deg) }
    //
    // An earlier version of this file invented nav--open and nav-is-open, which
    // appear nowhere in the CSS, so the button set classes nothing listened for
    // and the menu stayed clipped. On a phone that left the site with no
    // navigation at all, and it went unnoticed because the links are present in
    // the DOM and a check that only asks whether they exist passes.
    function setOpen(open) {
      body.classList.toggle('menu-is-open', open);
      // Hover and tap drive the same rules, so the open menu looks the same
      // either way.
      body.classList.toggle('nav-is-hovered', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    toggle.addEventListener('click', function () {
      setOpen(!body.classList.contains('menu-is-open'));
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && body.classList.contains('menu-is-open')) {
        setOpen(false);
        toggle.focus();
      }
    });
  }
})();
