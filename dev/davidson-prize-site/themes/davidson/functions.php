<?php
/**
 * Theme setup for The Davidson Prize.
 *
 * The design CSS is the stylesheet from the live Craft site, kept at the same
 * relative path so its font URLs resolve without rewriting. Everything the
 * templates need beyond that lives here.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

const DAVIDSON_THEME_VERSION = '0.1.0';

function davidson_setup(): void
{
    add_theme_support('title-tag');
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
    return (string) ($post->post_excerpt ?: $post->post_title);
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
function davidson_nav_item_class(array $classes, $item, $args): array
{
    if (isset($args->theme_location) && $args->theme_location === 'primary') {
        $classes[] = 'nav__list__item';
    }
    return $classes;
}
add_filter('nav_menu_css_class', 'davidson_nav_item_class', 10, 3);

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
function davidson_body_classes(array $classes): array
{
    if (is_page()) {
        $slug = (string) get_post_field('post_name', get_queried_object_id());
        $map = [
            'terms-and-conditions' => 'termsConditions',
            'privacy-policy'       => 'privacyPolicy',
            'faq'                  => 'faq',
        ];
        if (isset($map[$slug])) {
            $classes[] = $map[$slug];
        }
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
function davidson_figure(int $attachment_id, string $size = 'davidson-hero', array $attr = []): void
{
    if (!$attachment_id) {
        return;
    }

    $meta = wp_get_attachment_metadata($attachment_id);
    $width = (int) ($meta['width'] ?? 0);
    $height = (int) ($meta['height'] ?? 0);
    // 50% matches the design's own default, and is what an image whose
    // dimensions WordPress could not read falls back to.
    $ratio = ($width > 0 && $height > 0) ? ($height / $width) * 100 : 50.0;

    $caption = wp_get_attachment_caption($attachment_id);
    ?>
    <figure class="fullscreen-image wrapper block-margin-bottom reveal">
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
            <figcaption class="caption txt-small"><?php echo esc_html($caption); ?></figcaption>
        <?php endif; ?>
    </figure>
    <?php
}
