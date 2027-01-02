<?php
/**
 * Theme setup for The Davidson Prize.
 *
 * The design CSS is the stylesheet from the live Craft site, kept at the same
 * relative path so its font URLs resolve without rewriting. Everything the
 * templates need beyond that lives here.
 */

declare(strict_types=1);

require_once __DIR__ . '/includes/header-settings.php';
require_once __DIR__ . '/includes/patterns.php';
require_once __DIR__ . '/includes/home.php';

if (!defined('ABSPATH')) {
    exit;
}

const DAVIDSON_THEME_VERSION = '0.1.0';

function davidson_setup(): void
{
    add_theme_support('title-tag');
    add_theme_support('custom-logo', ['height' => 123, 'width' => 120, 'flex-height' => true, 'flex-width' => true]);
    add_theme_support('post-thumbnails');
    add_theme_support('html5', ['search-form', 'gallery', 'caption', 'style', 'script']);
    add_theme_support('responsive-embeds');

    register_nav_menus([
        'primary' => 'Primary navigation',
        'footer'  => 'Footer links',
    ]);

    // The live site declares en-US while being written in British English by a
    // charity registered in England and Wales.
    add_filter('language_attributes', static function (string $output): string {
        return str_replace('en-US', 'en-GB', $output);
    });
}
add_action('after_setup_theme', 'davidson_setup');

function davidson_assets(): void
{
    $dir = get_stylesheet_directory();
    $uri = get_stylesheet_directory_uri();

    wp_enqueue_style(
        'davidson-site',
        $uri . '/assets/styles/build/site.css',
        [],
        (string) filemtime($dir . '/assets/styles/build/site.css')
    );

    wp_enqueue_style(
        'davidson-additions',
        $uri . '/assets/styles/build/additions.css',
        ['davidson-site'],
        (string) filemtime($dir . '/assets/styles/build/additions.css')
    );

    wp_enqueue_script(
        'davidson-nav',
        $uri . '/assets/js/nav.js',
        [],
        (string) filemtime($dir . '/assets/js/nav.js'),
        true
    );
}
add_action('wp_enqueue_scripts', 'davidson_assets');

/**
 * Serve the font from this origin.
 *
 * On the live site the www pages request the font from the apex, which sends no
 * Access-Control-Allow-Origin, so Chromium blocks it and the whole site falls
 * back to a system face. Preloading it from the theme's own origin avoids both
 * the cross-origin request and the flash of fallback text.
 */
function davidson_preload_font(): void
{
    $href = get_stylesheet_directory_uri() . '/assets/fonts/FKGrotesk-Regular.woff2';
    printf(
        '<link rel="preload" href="%s" as="font" type="font/woff2" crossorigin>' . "\n",
        esc_url($href)
    );
}
add_action('wp_head', 'davidson_preload_font', 1);

/**
 * The prize year currently being shown, or the most recent complete one.
 */
function davidson_current_year(): ?WP_Post
{
    static $cached = false;
    if ($cached !== false) {
        return $cached;
    }
    $years = get_posts([
        'post_type'   => 'prize_year',
        'numberposts' => 1,
        'orderby'     => 'name',
        'order'       => 'DESC',
    ]);
    return $cached = ($years ? $years[0] : null);
}

/**
 * An image's alt text, falling back to its caption and then its title.
 *
 * The live site has no alt text at all: 12 of 12 images on the homepage, 35 of
 * 35 on the stories index. Rather than emit an empty attribute, the theme asks
 * for the best description the media library holds and the editor can see what
 * is missing.
 */
/**
 * The mark used as the logo in the footer.
 *
 * The live site draws an SVG here. This theme has no copy of that file, so it
 * uses whatever logo has been uploaded in the Customiser and falls back to the
 * site name, which is what the header shows too. Uploading the real mark under
 * Appearance then Customise then Site Identity puts it in both places.
 */
/**
 * Live's arrow, copied from its markup rather than redrawn.
 *
 * It sits inside the title block of every story card, which is positioned, and
 * the stylesheet parks it at the top right of that block. The stroke colour is
 * live's own near-black rather than currentColor, because live hard-codes it.
 */
/**
 * The stories index shows every story, as live's does.
 *
 * Live's /stories is one column of all 34 posts with no pagination at all. The
 * template said so in a comment but still paginated, so the rebuild showed ten
 * where live shows every one. The pagination markup is left in place and only
 * renders when there is more than one page, so setting a page size in Settings
 * brings it back without editing a file.
 */
function davidson_show_every_story(WP_Query $query): void
{
    if (is_admin() || !$query->is_main_query() || !$query->is_home()) {
        return;
    }

    $query->set('posts_per_page', -1);
    // Live's own order, held in menu_order because Craft publishes no dates.
    // Without this the index runs in import order, which is arbitrary.
    $query->set('orderby', ['menu_order' => 'ASC', 'date' => 'DESC']);
}
add_action('pre_get_posts', 'davidson_show_every_story');

function davidson_arrow(): string
{
    return '<svg class="arrow-icon" width="30" height="20" viewBox="0 0 30 20" '
        . 'xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">'
        . '<g stroke="#1D1D1B" stroke-width="2" fill="none" fill-rule="evenodd">'
        . '<path d="M20 19l8.0526316-9L20 1M0 10.05263158h27.7368421"></path>'
        . '</g></svg>';
}

function davidson_logo_mark(): string
{
    $logo_id = (int) get_theme_mod('custom_logo');
    if ($logo_id) {
        return wp_get_attachment_image($logo_id, 'medium', false, [
            'alt'     => '',
            'loading' => 'lazy',
        ]);
    }

    return '<span class="txt-large txt-uppercase">'
        . esc_html(get_bloginfo('name'))
        . '</span>';
}

function davidson_alt(int $attachment_id): string
{
    $alt = (string) get_post_meta($attachment_id, '_wp_attachment_image_alt', true);
    if ($alt !== '') {
        return $alt;
    }
    $post = get_post($attachment_id);
    if (!$post) {
        return '';
    }

    // The caption, but never the title: for anything sideloaded the title is
    // the upload's own name, so this read out "home-feature" and "home-about".
    // An image with neither is left with an empty alt, which a screen reader
    // passes over, rather than being given a slug to announce.
    return (string) $post->post_excerpt;
}

/**
 * Put the award term, the year and the studio on a project's title in the
 * admin list, so 96 projects are navigable without opening each one.
 */
function davidson_project_columns(array $columns): array
{
    $new = [];
    foreach ($columns as $key => $label) {
        $new[$key] = $label;
        if ($key === 'title') {
            $new['project_year'] = 'Year';
            $new['studio'] = 'Studio';
        }
    }
    return $new;
}
add_filter('manage_project_posts_columns', 'davidson_project_columns');

function davidson_project_column(string $column, int $post_id): void
{
    if ($column === 'project_year' || $column === 'studio') {
        echo esc_html((string) get_post_meta($post_id, $column, true));
    }
}
add_action('manage_project_posts_custom_column', 'davidson_project_column', 10, 2);

/**
 * Order the project list by year, newest first, in the admin and on archives.
 */
function davidson_project_order(WP_Query $query): void
{
    if (is_admin() && !$query->is_main_query()) {
        return;
    }
    if ($query->get('post_type') === 'project' && !$query->get('orderby')) {
        $query->set('meta_key', 'project_year');
        $query->set('orderby', ['meta_value_num' => 'DESC', 'title' => 'ASC']);
    }
}
add_action('pre_get_posts', 'davidson_project_order');

/**
 * Match the live navigation markup.
 *
 * The stylesheet is written against a specific structure: a .nav__list whose
 * first item is li.menu-item holding the word "Menu", with the real links as
 * li.nav__list__item each containing an empty span that the hover rules
 * animate. WordPress does not produce that on its own, so the list item class
 * is filtered and the Menu item is prepended.
 */
/**
 * The section of the site a menu item stands for, or '' for none.
 *
 * Keyed on where the link points rather than on its label, so renaming an item
 * in the admin does not quietly stop it matching.
 */
function davidson_menu_item_section($item): string
{
    $path = trim((string) parse_url((string) $item->url, PHP_URL_PATH), '/');

    return $path === '' ? 'home' : basename($path);
}

/**
 * Whether a menu item stands for the page being viewed.
 *
 * This is not WordPress's own current-item classes, for reasons in both
 * directions.
 *
 * They are too narrow. Above 767px the design shows only the current item at
 * rest and reveals the rest when the header is hovered, so a page with nothing
 * marked has an empty navigation and a header that collapses to the logo. An
 * exact-match-only rule left every project and every prize year in that state,
 * because those sit under Results without being it.
 *
 * They are also too broad. WordPress puts `current_page_parent` on the
 * posts-page item for singular views it does not own, which marked Stories
 * while a prize year was on screen.
 *
 * So the section is worked out from the view itself.
 */
function davidson_menu_item_is_current($item): bool
{
    $section = davidson_menu_item_section($item);

    if (is_front_page()) {
        return $section === 'home';
    }

    if (is_home() || is_singular('post')) {
        return $section === 'stories';
    }

    // A project and a prize year both live under Results, as does either
    // archive, and the design gives them one colour between them.
    if (is_singular(['project', 'prize_year'])
        || is_post_type_archive(['project', 'prize_year'])
        || is_tax(['prize_year', 'discipline'])) {
        return in_array($section, ['results', 'awards'], true);
    }

    if (is_page()) {
        return $section === get_post_field('post_name', get_queried_object_id());
    }

    return false;
}

function davidson_nav_item_class(array $classes, $item, $args): array
{
    if (!isset($args->theme_location) || $args->theme_location !== 'primary') {
        return $classes;
    }

    // The class list is replaced, not added to. WordPress puts `menu-item` on
    // every item it renders, and the stylesheet reserves that name for the one
    // collapsed "Menu" label it hides above 767px:
    //
    //     .nav__list li.menu-item { display: none }
    //
    // Appending left that class in place, so the rule hid the whole menu and
    // every desktop page showed a bare + in the corner with no links at all.
    // It survived the build because the markup checks only looked for the
    // items in the DOM, where they were present the whole time.
    //
    // `is-active` is the stylesheet's own name for the current page, which it
    // marks with a dot, so WordPress's current-item classes are translated
    // rather than passed through.
    return davidson_menu_item_is_current($item)
        ? ['nav__list__item', 'is-active']
        : ['nav__list__item'];
}
add_filter('nav_menu_css_class', 'davidson_nav_item_class', 10, 3);

/**
 * Each link carries the background colour of the page it points at, which the
 * header reads on hover. Keyed on the link's own slug so a menu rebuilt in the
 * admin keeps its colours without anyone editing the theme.
 */
function davidson_nav_link_attributes(array $atts, $item, $args): array
{
    if (!isset($args->theme_location) || $args->theme_location !== 'primary') {
        return $atts;
    }

    $colours = [
        'the-prize'  => '#d9d9d9',
        'results'    => '#685bc7',
        'awards'     => '#685bc7',
        'stories'    => '#00bf6f',
        'about-alan' => '#f2a900',
    ];

    $path = trim((string) parse_url((string) ($atts['href'] ?? ''), PHP_URL_PATH), '/');
    $slug = $path === '' ? '' : basename($path);

    $atts['class']       = trim(($atts['class'] ?? '') . ' nav-item');
    $atts['data-colour'] = $colours[$slug] ?? '#78e6d0';

    return $atts;
}
add_filter('nav_menu_link_attributes', 'davidson_nav_link_attributes', 10, 3);

function davidson_nav_item_span(string $item_output, $item, $depth, $args): string
{
    if (isset($args->theme_location) && $args->theme_location === 'primary') {
        return '<span aria-hidden="true"></span>' . $item_output;
    }
    return $item_output;
}
add_filter('walker_nav_menu_start_el', 'davidson_nav_item_span', 10, 4);

function davidson_nav_menu_label(string $items, $args): string
{
    if (isset($args->theme_location) && $args->theme_location === 'primary') {
        return '<li class="menu-item is-active"><span aria-hidden="true"></span>Menu</li>' . $items;
    }
    return $items;
}
add_filter('wp_nav_menu_items', 'davidson_nav_menu_label', 10, 2);

/**
 * The live markup puts the body classes the stylesheet keys on, such as
 * .termsConditions and .privacyPolicy, on specific pages. Add them by slug so
 * those rules keep working.
 */
/**
 * Whether any item in the primary menu stands for the page being viewed.
 *
 * Above 767px the design shows only the current item at rest, so a page that
 * no menu item covers has an empty navigation and a header collapsed to the
 * logo. That is every page of the collaborators board, which is not in the
 * menu at all. Such a page gets `nav-shows-all` on the body and shows the
 * whole menu, which is what the design already does on the home page and the
 * policy pages.
 */
function davidson_menu_has_current(): bool
{
    $locations = get_theme_mod('nav_menu_locations', []);
    $menu = is_array($locations) ? (int) ($locations['primary'] ?? 0) : 0;
    if (!$menu) {
        return false;
    }

    foreach ((array) wp_get_nav_menu_items($menu) as $item) {
        if (davidson_menu_item_is_current($item)) {
            return true;
        }
    }

    return false;
}

function davidson_body_classes(array $classes): array
{
    // The design keys off a class on the body, one per page type, and
    // without it the page falls back to the default teal. Six of these
    // share one rule that paints the background grey, so a year page, a
    // project, a story and the policy pages were all the wrong colour until
    // this mapped them.
    //
    // "finalist" on a project page is the live site's own name for the type
    // and is not read as the award: body.winner and body.longlist carry no
    // rules at all, so keying this off the award would leave every winner
    // unstyled. The award lives in the taxonomy, where it can be trusted.
    if (is_singular('project')) {
        $classes[] = 'finalist';
    } elseif (is_singular('prize_year')) {
        $classes[] = 'results';
    } elseif (is_post_type_archive('prize_year') || is_post_type_archive('project')) {
        // Both are results listings, so both take the grey the design gives
        // that type. The purple body.award is the other candidate and is the
        // #685BC7 that fails AA at 3.91:1.
        $classes[] = 'resultsByYear';
    } elseif (is_singular('post')) {
        $classes[] = 'stories';
    } elseif (is_home()) {
        $classes[] = 'stories-index';
    } elseif (is_front_page()) {
        $classes[] = 'home';
    } elseif (is_page()) {
        $slug = (string) get_post_field('post_name', get_queried_object_id());
        $map = [
            'terms-and-conditions' => 'termsConditions',
            'privacy-policy'       => 'privacyPolicy',
            'faq'                  => 'faq',
            'the-prize'            => 'thePrize',
            'about-alan'           => 'aboutAlan',
        ];
        if (isset($map[$slug])) {
            $classes[] = $map[$slug];
        }
    }

    if (!davidson_menu_has_current()) {
        $classes[] = 'nav-shows-all';
    }

    return $classes;
}
add_filter('body_class', 'davidson_body_classes');

/**
 * A full-width image in the aspect-ratio box the design expects.
 *
 * The stylesheet gives .img-wrapper height: 0 and positions the image inside
 * it absolutely, so the box's height comes entirely from a padding-bottom
 * percentage set inline. Without it the figure collapses to nothing and the
 * image never appears, which is what happened here before the ratio was
 * worked out from the file.
 *
 * The live site writes 50% on every image whatever its shape. That is read
 * off the attachment instead, so a portrait image is not stretched to a
 * landscape box.
 */
function davidson_figure(int $attachment_id, string $size = 'davidson-hero', array $attr = [], string $caption = ''): void
{
    if (!$attachment_id) {
        return;
    }

    // 56.25% is 16:9, which is what the live site sets on every one of these
    // figures whatever shape the file itself is: the picture is cropped to the
    // band rather than the band stretched to the picture. Deriving the ratio
    // from the file instead made the two home page images 178px and 224px
    // taller than they are on live.
    $ratio = 56.25;

    // A caption passed in wins, so a figure whose words live in the
    // Customiser rather than on the attachment can still carry them.
    $caption = $caption !== '' ? $caption : (string) wp_get_attachment_caption($attachment_id);
    ?>
    <figure class="fullscreen-image wrapper margin-bottom reveal">
        <picture class="img-wrapper" style="padding-bottom: <?php echo esc_attr(number_format($ratio, 4, '.', '')); ?>%">
            <?php
            echo wp_get_attachment_image($attachment_id, $size, false, array_merge([
                'alt'     => davidson_alt($attachment_id),
                'sizes'   => '100vw',
                'loading' => 'lazy',
            ], $attr));
            ?>
        </picture>
        <?php if ($caption) : ?>
            <figcaption class="caption txt-small txt-uppercase"><p><?php echo esc_html($caption); ?></p></figcaption>
        <?php endif; ?>
    </figure>
    <?php
}

/**
 * A key date as the source gave it, with a weekday only where one is earned.
 *
 * The live site types the weekday by hand and gets it wrong: the home page
 * says the 2026 deadline is "Thursday 02 March 2026" and /the-prize says
 * "Monday 02 March 2026", which is the correct one. Deriving the weekday
 * from the date is what stops that.
 *
 * It can only be derived from a date that names a day. "June 2026" does not,
 * and strtotime happily turns it into 1 June, which would print "Monday 1
 * June 2026" and state a day the Foundation never announced. A date with no
 * day, or one that names two months, is passed through untouched.
 *
 * A time is kept: "18:00 BST on 21 May 2026" is a submission deadline, and
 * the hour is the half that matters.
 */
function davidson_key_date(string $raw): string
{
    $raw = trim($raw);
    if ($raw === '') {
        return '';
    }

    if (!preg_match('/\b(\d{1,2})\s+([A-Z][a-z]+)\s+(\d{4})\b/', $raw, $m)) {
        return $raw;
    }

    $timestamp = strtotime("{$m[1]} {$m[2]} {$m[3]}");
    if ($timestamp === false) {
        return $raw;
    }

    $formatted = wp_date('l j F Y', $timestamp);

    // Any clock time stated before the date, e.g. "18:00 BST on 21 May".
    if (preg_match('/\b(\d{1,2}[:.]\d{2}\s*(?:[A-Z]{2,4})?)\s+on\b/', $raw, $time)) {
        $formatted .= ', ' . trim($time[1]);
    }

    return $formatted;
}
