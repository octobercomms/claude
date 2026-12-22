<?php
/**
 * Load each year's own details into its prize_year record.
 *
 * Usage:  php tools/import-years.php <wordpress-dir> <years.json> [--dry-run]
 *
 * The project import fills the projects; this fills the year around them, so
 * the year pages and the home page stop rendering their shells.
 *
 * Judges are separate judge posts rather than rows on the year, because the
 * same person sits on more than one jury and their seat changes: Neil Emery
 * won in 2025 and judged in 2026. One post per person, one seat per year,
 * and the Chair flag lives on the seat.
 *
 * Idempotent, matched on the year and on the judge's name.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    exit("CLI only\n");
}

$wpPath = $argv[1] ?? null;
$jsonPath = $argv[2] ?? null;
$dryRun = in_array('--dry-run', $argv, true);

if (!$wpPath || !is_file("$wpPath/wp-load.php") || !$jsonPath || !is_file($jsonPath)) {
    exit("usage: php import-years.php <wordpress-dir> <years.json> [--dry-run]\n");
}

$_SERVER['HTTP_HOST'] = 'localhost';
$_SERVER['REQUEST_URI'] = '/';
$_SERVER['REQUEST_METHOD'] = 'GET';
require_once "$wpPath/wp-load.php";
require_once ABSPATH . 'wp-admin/includes/file.php';
require_once ABSPATH . 'wp-admin/includes/media.php';
require_once ABSPATH . 'wp-admin/includes/image.php';

$data = json_decode((string) file_get_contents($jsonPath), true, 512, JSON_THROW_ON_ERROR);

/** The prize_year post for a year, created if it is not there yet. */
function davidson_year_post(int $year, bool $dryRun): ?int
{
    $found = get_posts([
        'post_type'   => 'prize_year',
        'post_status' => 'any',
        'numberposts' => 1,
        'fields'      => 'ids',
        'name'        => (string) $year,
    ]);
    if ($found) {
        return (int) $found[0];
    }
    if ($dryRun) {
        return null;
    }

    $id = wp_insert_post([
        'post_type'   => 'prize_year',
        'post_status' => 'publish',
        'post_title'  => (string) $year,
        'post_name'   => (string) $year,
    ], true);
    if (is_wp_error($id)) {
        return null;
    }
    update_post_meta((int) $id, 'year', (string) $year);
    return (int) $id;
}

/**
 * The judge post for a person, created once and reused across years.
 *
 * Matched on the name as the site writes it, post-nominals included, because
 * that is the only identifier the source gives.
 */
function davidson_judge_post(string $name, string $photo, bool $dryRun): ?int
{
    $found = get_posts([
        'post_type'   => 'judge',
        'post_status' => 'any',
        'numberposts' => 1,
        'fields'      => 'ids',
        'title'       => $name,
    ]);
    $id = $found ? (int) $found[0] : null;

    if (!$id) {
        if ($dryRun) {
            return null;
        }
        $created = wp_insert_post([
            'post_type'   => 'judge',
            'post_status' => 'publish',
            'post_title'  => $name,
        ], true);
        if (is_wp_error($created)) {
            return null;
        }
        $id = (int) $created;
    }

    if (!$dryRun && $photo !== '' && !has_post_thumbnail($id)) {
        $existing = get_posts([
            'post_type'   => 'attachment',
            'post_status' => 'any',
            'numberposts' => 1,
            'fields'      => 'ids',
            'meta_key'    => 'davidson_source_url',
            'meta_value'  => $photo,
        ]);
        $attachment = $existing ? (int) $existing[0] : null;

        if (!$attachment) {
            $tmp = download_url($photo, 60);
            if (!is_wp_error($tmp)) {
                $file = [
                    'name'     => sanitize_title($name) . '-' . basename((string) parse_url($photo, PHP_URL_PATH)),
                    'tmp_name' => $tmp,
                ];
                $sideloaded = media_handle_sideload($file, $id, null);
                if (is_wp_error($sideloaded)) {
                    @unlink($tmp);
                } else {
                    $attachment = (int) $sideloaded;
                    update_post_meta($attachment, 'davidson_source_url', $photo);
                    // A portrait of a named person, which is what alt text is
                    // for. Unlike the project renders, this one can be
                    // described from what the page already tells us.
                    update_post_meta($attachment, '_wp_attachment_image_alt', $name);
                }
            }
        }

        if ($attachment) {
            set_post_thumbnail($id, $attachment);
        }
    }

    return $id;
}

$years = 0;
$judgesSeen = [];
$seats = 0;
$advisors = 0;
$photos = 0;

foreach ($data['years'] ?? [] as $entry) {
    $year = (int) ($entry['year'] ?? 0);
    if (!$year) {
        continue;
    }

    $yearId = davidson_year_post($year, $dryRun);
    if (!$yearId && !$dryRun) {
        fwrite(STDERR, "  could not create prize_year $year\n");
        continue;
    }

    $jury = [];
    $advisorSeats = [];
    foreach ($entry['judges'] ?? [] as $person) {
        $name = (string) ($person['name'] ?? '');
        if ($name === '') {
            continue;
        }
        $judgeId = davidson_judge_post($name, (string) ($person['photo'] ?? ''), $dryRun);
        $judgesSeen[$name] = true;
        if (!empty($person['photo'])) {
            $photos++;
        }

        $seat = [
            'judge_id'     => $judgeId ?? 0,
            'role'         => (string) ($person['role'] ?? ''),
            'organisation' => (string) ($person['practice'] ?? ''),
            'url'          => (string) ($person['url'] ?? ''),
        ];

        if (!empty($person['advisor'])) {
            $advisorSeats[] = $seat;
            $advisors++;
        } else {
            $seat['is_chair'] = !empty($person['chair']);
            $jury[] = $seat;
            $seats++;
        }
    }

    if ($dryRun) {
        $years++;
        continue;
    }

    update_post_meta($yearId, 'theme_title', (string) ($entry['theme_title'] ?? ''));
    update_post_meta($yearId, 'theme_statement', (string) ($entry['theme_statement'] ?? ''));

    $prizes = $entry['prizes'] ?? [];
    foreach (['winner' => 'prize_main', 'finalist' => 'prize_finalist', 'total' => 'prize_total'] as $from => $to) {
        if (!empty($prizes[$from])) {
            update_post_meta($yearId, $to, (string) $prizes[$from]);
        }
    }

    foreach (['process', 'entry_requirements'] as $field) {
        if (!empty($entry[$field])) {
            update_post_meta($yearId, $field, (string) $entry[$field]);
        }
    }

    $partner = $entry['creative_partner'] ?? [];
    if (!empty($partner['name'])) {
        update_post_meta($yearId, 'creative_partner', (string) $partner['name']);
        update_post_meta($yearId, 'creative_partner_url', (string) ($partner['url'] ?? ''));
    }

    davidson_set_meta_list($yearId, 'key_dates', $entry['key_dates'] ?? []);
    davidson_set_meta_list($yearId, 'jury', $jury);
    davidson_set_meta_list($yearId, 'expert_advisors', $advisorSeats);

    $years++;
}

printf(
    "%s  years %d  judges %d  jury seats %d  advisor seats %d  photos %d\n",
    $dryRun ? 'DRY RUN' : 'DONE',
    $years,
    count($judgesSeen),
    $seats,
    $advisors,
    $photos
);
