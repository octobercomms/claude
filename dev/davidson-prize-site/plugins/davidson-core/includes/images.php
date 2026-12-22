<?php
/**
 * Image handling.
 *
 * The live site's weight is its worst measurable problem: the homepage ships
 * about 52 MB, of which a single unposted, autoplaying video is 42 MB and six
 * judge headshots are PNGs between 762 KB and 1.1 MB each. Rebuilding on
 * WordPress without changing the output format would reproduce that, because
 * Craft's originals are PNGs and WordPress keeps the format it is given.
 *
 * Measured on playdeck-PLAYDECK-1.png, a 2280 x 1140 render, 22 December 2026:
 *
 *   width   PNG        WebP      saving
 *   1024    1118.5 KB  119.5 KB  9.4x
 *   1536    2302.7 KB  210.6 KB  10.9x
 *   2048    3762.9 KB  313.7 KB  12.0x
 *
 * WebP carries alpha, so logos and anything else transparent survive the
 * change. The uploaded original is untouched: only the generated sizes, which
 * are what the srcset actually serves, become WebP.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

/**
 * Generate every resized image as WebP.
 */
function davidson_image_output_format(array $formats): array
{
    $formats['image/png'] = 'image/webp';
    $formats['image/jpeg'] = 'image/webp';
    return $formats;
}
add_filter('image_editor_output_format', 'davidson_image_output_format');

/**
 * 82 is where the saving stops being free. Below it the gradients in an
 * architectural render start to band.
 */
function davidson_webp_quality(int $quality, string $mime): int
{
    return $mime === 'image/webp' ? 82 : $quality;
}
add_filter('wp_editor_set_quality', 'davidson_webp_quality', 10, 2);

/**
 * Sizes that suit full-bleed imagery on a wide screen.
 *
 * The stock set stops at 2048, and the project pages are full-bleed, so on a
 * 1440 px screen at 2x the browser has nothing wide enough and takes the
 * original: 4.6 MB where 314 KB would do.
 */
function davidson_image_sizes(): void
{
    add_image_size('davidson-hero', 2280, 0, false);
    add_image_size('davidson-wide', 1600, 0, false);
}
add_action('after_setup_theme', 'davidson_image_sizes');

/**
 * Stop WordPress serving the untouched original in a srcset. It is the one
 * file that was never converted, so letting it in undoes the rest.
 */
function davidson_drop_full_size_from_srcset(array $sources): array
{
    foreach ($sources as $width => $source) {
        if (str_ends_with(strtolower($source['url']), '.png') || str_ends_with(strtolower($source['url']), '.jpg')) {
            unset($sources[$width]);
        }
    }
    return $sources ?: [];
}
add_filter('wp_calculate_image_srcset', 'davidson_drop_full_size_from_srcset');
