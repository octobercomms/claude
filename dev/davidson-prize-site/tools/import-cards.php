<?php
/**
 * Makes the story cards match live's: their order, and their summary.
 *
 * Craft publishes no dates, so every imported post carries the date it was
 * imported on and "the latest three" is whichever three the database happens
 * to return. The home page showed three stories live does not.
 *
 * The order is stored in menu_order rather than as invented publication dates.
 * A made-up date is not confined to the ordering: it goes into the sitemap,
 * the feed and the admin list, where it reads as fact. menu_order carries the
 * same information and claims nothing.
 *
 * A story written in WordPress later gets menu_order 0 and so sorts above all
 * of these, which is what an editor would expect of a new post.
 *
 * The summary is live's hand-written one. Given no excerpt WordPress writes
 * its own from the body, always 55 words, so every card came out the same
 * height and taller than live's, by 67px on two of the three the home page
 * shows and 201px on the third.
 *
 *   php import-cards.php [wordpress-dir] [story-cards.json] [--dry-run]
 *
 * Both paths are optional: the control panel this is run from has one
 * single-line field for the whole command.
 */

declare(strict_types=1);

function davidson_cards_default_wp_dir(): string
{
    foreach ([dirname(__DIR__) . '/public_html', dirname(__DIR__)] as $candidate) {
        if (is_file($candidate . '/wp-load.php')) {
            return $candidate;
        }
    }

    return '';
}

// Flags are filtered out first, so "--dry-run" is never read as a path.
$positional = array_values(array_filter(
    array_slice($argv ?? [], 1),
    static fn (string $a): bool => $a !== '' && $a[0] !== '-'
));

$wpDir = $positional[0] ?? davidson_cards_default_wp_dir();
$jsonPath = $positional[1] ?? (__DIR__ . '/story-cards.json');
$dry = in_array('--dry-run', $argv ?? [], true);

if (PHP_SAPI !== 'cli' && !defined('DAVIDSON_IMPORT_RUNNER')) {
    exit("This script runs from the command line.\n");
}

if ($wpDir === '' || !is_file($wpDir . '/wp-load.php')) {
    exit("Could not find wp-load.php. Pass the WordPress directory as the first argument.\n");
}

if (!is_file($jsonPath)) {
    exit("Could not find $jsonPath\n");
}

$data = json_decode((string) file_get_contents($jsonPath), true);

if (!is_array($data) || empty($data['stories'])) {
    exit("$jsonPath has no stories in it.\n");
}

if (!defined('WP_USE_THEMES')) {
    define('WP_USE_THEMES', false);
}

require $wpDir . '/wp-load.php';

$ordered = 0;
$summarised = 0;
$already = 0;
$missing = [];

foreach ($data['stories'] as $story) {
    $slug = (string) ($story['slug'] ?? '');
    $position = (int) ($story['position'] ?? 0);

    if ($slug === '' || $position < 1) {
        continue;
    }

    $post = get_page_by_path($slug, OBJECT, 'post');

    if (!$post instanceof WP_Post) {
        $missing[] = $slug;
        continue;
    }

    $summary = trim((string) ($story['summary'] ?? ''));
    $update = ['ID' => $post->ID];

    if ((int) $post->menu_order !== $position) {
        $update['menu_order'] = $position;
        $ordered++;
    }

    // Only when live has one and it differs. A summary someone has edited in
    // WordPress is left alone when it already matches, and an empty one on
    // live never blanks an excerpt that is already there.
    if ($summary !== '' && $post->post_excerpt !== $summary) {
        $update['post_excerpt'] = $summary;
        $summarised++;
    }

    if (count($update) === 1) {
        $already++;
        continue;
    }

    if (!$dry) {
        wp_update_post($update);
    }
}

printf(
    "%s  ordered %d  summaries %d  already right %d  not found %d%s\n",
    $dry ? 'DRY RUN' : 'DONE',
    $ordered,
    $summarised,
    $already,
    count($missing),
    $missing ? ' (' . implode(', ', array_slice($missing, 0, 5)) . ')' : ''
);
