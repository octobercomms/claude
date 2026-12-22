<?php
/**
 * Import the scraped JSON into WordPress.
 *
 * Usage:  php tools/import.php <path-to-wordpress> <content.json> [--dry-run]
 *
 * Idempotent: a second run updates the posts it made the first time rather
 * than creating duplicates, matched on the source URL stored in meta. That
 * matters because the scrape will be re-run as the live site changes before
 * the cutover.
 *
 * Images are not downloaded here. Their URLs are stored in meta and a separate
 * pass sideloads them, so a failed download never leaves content half-imported.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    exit("CLI only\n");
}

[$script, $wpPath, $jsonPath] = array_pad(array_slice($argv, 0, 3), 3, null);
$dryRun = in_array('--dry-run', $argv, true);

if (!$wpPath || !$jsonPath) {
    exit("usage: php import.php <wordpress-dir> <content.json> [--dry-run]\n");
}
if (!is_file("$wpPath/wp-load.php")) {
    exit("no wp-load.php in $wpPath\n");
}
if (!is_file($jsonPath)) {
    exit("no such file: $jsonPath\n");
}

$_SERVER['HTTP_HOST'] = 'localhost';
$_SERVER['REQUEST_URI'] = '/';
$_SERVER['REQUEST_METHOD'] = 'GET';
require_once "$wpPath/wp-load.php";

$data = json_decode((string) file_get_contents($jsonPath), true, 512, JSON_THROW_ON_ERROR);

$stats = ['prize_year' => 0, 'project' => 0, 'story' => 0, 'skipped' => 0, 'images' => 0];

/**
 * Find a post previously imported from this URL, so a re-run updates instead
 * of duplicating.
 */
function davidson_find_by_source(string $url, string $post_type): ?int
{
    $found = get_posts([
        'post_type'        => $post_type,
        'post_status'      => 'any',
        'numberposts'      => 1,
        'fields'           => 'ids',
        'meta_key'         => 'source_url',
        'meta_value'       => $url,
        'suppress_filters' => false,
    ]);
    return $found ? (int) $found[0] : null;
}

/**
 * Turn the scraped body blocks into block-editor markup. Headings come through
 * as headings rather than the styled paragraphs the Craft site uses, which is
 * what makes the content navigable by screen reader and by the editor's
 * document outline.
 */
function davidson_body_to_blocks(array $body): string
{
    $out = [];
    foreach ($body as $block) {
        $text = wp_kses_post($block['text'] ?? '');
        if ($text === '') {
            continue;
        }
        if (($block['type'] ?? 'text') === 'heading') {
            $out[] = "<!-- wp:heading {\"level\":2} -->\n<h2>{$text}</h2>\n<!-- /wp:heading -->";
        } else {
            $out[] = "<!-- wp:paragraph -->\n<p>{$text}</p>\n<!-- /wp:paragraph -->";
        }
    }
    return implode("\n\n", $out);
}

// ---------------------------------------------------------------- prize years

$yearIds = [];
$years = [];
foreach ($data['projects'] as $p) {
    if ($p['year']) {
        $years[(int) $p['year']] = true;
    }
}
krsort($years);

foreach (array_keys($years) as $year) {
    $existing = get_posts([
        'post_type'   => 'prize_year',
        'post_status' => 'any',
        'name'        => (string) $year,
        'numberposts' => 1,
        'fields'      => 'ids',
    ]);
    $args = [
        'post_type'   => 'prize_year',
        'post_title'  => "The Davidson Prize {$year}",
        'post_name'   => (string) $year,
        'post_status' => 'publish',
    ];
    if ($existing) {
        $args['ID'] = (int) $existing[0];
        $id = $dryRun ? (int) $existing[0] : wp_update_post($args, true);
    } else {
        $id = $dryRun ? 0 : wp_insert_post($args, true);
    }
    if (is_wp_error($id)) {
        fwrite(STDERR, "year {$year}: " . $id->get_error_message() . "\n");
        continue;
    }
    $yearIds[$year] = (int) $id;
    if (!$dryRun) {
        update_post_meta((int) $id, 'year', $year);
        update_post_meta((int) $id, 'status', 'complete');
    }
    $stats['prize_year']++;
}

// ------------------------------------------------------------------- projects

$awardTerms = [
    'winner'           => 'winner',
    'peoples_choice'   => 'peoples-choice',
    'highly_commended' => 'highly-commended',
    'finalist'         => 'finalist',
    'longlist'         => 'longlist',
];

foreach ($data['projects'] as $p) {
    $title = trim((string) ($p['title'] ?? ''));
    if ($title === '') {
        $stats['skipped']++;
        fwrite(STDERR, "skipped, no title: {$p['url']}\n");
        continue;
    }

    $args = [
        'post_type'    => 'project',
        'post_title'   => $title,
        'post_name'    => $p['slug'],
        'post_status'  => 'publish',
        'post_content' => davidson_body_to_blocks($p['body'] ?? []),
        'post_excerpt' => (string) ($p['strapline'] ?? ''),
    ];

    $existingId = davidson_find_by_source($p['url'], 'project');
    if ($existingId) {
        $args['ID'] = $existingId;
    }

    if ($dryRun) {
        $stats['project']++;
        $stats['images'] += count($p['images'] ?? []);
        continue;
    }

    $id = $existingId ? wp_update_post($args, true) : wp_insert_post($args, true);
    if (is_wp_error($id)) {
        fwrite(STDERR, "project {$p['slug']}: " . $id->get_error_message() . "\n");
        $stats['skipped']++;
        continue;
    }
    $id = (int) $id;

    update_post_meta($id, 'source_url', $p['url']);
    update_post_meta($id, 'project_year', (int) $p['year']);
    update_post_meta($id, 'studio', (string) ($p['studio'] ?? ''));
    update_post_meta($id, 'strapline', (string) ($p['strapline'] ?? ''));
    update_post_meta($id, 'film_url', (string) ($p['film'] ?? ''));
    davidson_set_meta_list($id, 'team_credits', $p['team'] ?? []);
    davidson_set_meta_list($id, 'judge_quotes', $p['judge_quotes'] ?? []);
    davidson_set_meta_list($id, 'pending_images', $p['images'] ?? []);

    $term = $awardTerms[$p['award']] ?? 'longlist';
    wp_set_object_terms($id, $term, 'award', false);

    $stats['project']++;
    $stats['images'] += count($p['images'] ?? []);
}

// -------------------------------------------------------------------- stories

foreach ($data['stories'] as $s) {
    $title = trim((string) ($s['title'] ?? ''));
    if ($title === '') {
        $stats['skipped']++;
        continue;
    }
    $args = [
        'post_type'    => 'post',
        'post_title'   => $title,
        'post_name'    => $s['slug'],
        'post_status'  => 'publish',
        'post_content' => davidson_body_to_blocks($s['body'] ?? []),
    ];
    $existingId = davidson_find_by_source($s['url'], 'post');
    if ($existingId) {
        $args['ID'] = $existingId;
    }
    if ($dryRun) {
        $stats['story']++;
        continue;
    }
    $id = $existingId ? wp_update_post($args, true) : wp_insert_post($args, true);
    if (is_wp_error($id)) {
        fwrite(STDERR, "story {$s['slug']}: " . $id->get_error_message() . "\n");
        $stats['skipped']++;
        continue;
    }
    update_post_meta((int) $id, 'source_url', $s['url']);
    davidson_set_meta_list((int) $id, 'pending_images', $s['images'] ?? []);
    $stats['story']++;
}

printf(
    "%s  years %d  projects %d  stories %d  skipped %d  images queued %d\n",
    $dryRun ? 'DRY RUN' : 'IMPORTED',
    $stats['prize_year'],
    $stats['project'],
    $stats['story'],
    $stats['skipped'],
    $stats['images']
);
