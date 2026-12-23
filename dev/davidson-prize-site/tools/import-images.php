<?php
/**
 * Download the queued images and attach them to their posts.
 *
 * Usage:  php tools/import-images.php <wordpress-dir> [--limit=N] [--dry-run]
 *
 * Separate from import.php on purpose: content lands first and cannot be left
 * half-written by a download that fails. Each post keeps its image URLs in
 * pending_images, and this walks that queue.
 *
 * Idempotent. Every attachment records the URL it came from, so a second run
 * skips what is already in the library rather than importing it twice.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    exit("CLI only\n");
}

$wpPath = $argv[1] ?? null;
$dryRun = in_array('--dry-run', $argv, true);
$limit = 0;
foreach ($argv as $arg) {
    if (str_starts_with($arg, '--limit=')) {
        $limit = (int) substr($arg, 8);
    }
}

if (!$wpPath || !is_file("$wpPath/wp-load.php")) {
    exit("usage: php import-images.php <wordpress-dir> [--limit=N] [--dry-run]\n");
}

$_SERVER['HTTP_HOST'] = 'localhost';
$_SERVER['REQUEST_URI'] = '/';
$_SERVER['REQUEST_METHOD'] = 'GET';
require_once "$wpPath/wp-load.php";
require_once ABSPATH . 'wp-admin/includes/file.php';
require_once ABSPATH . 'wp-admin/includes/media.php';
require_once ABSPATH . 'wp-admin/includes/image.php';

/**
 * An attachment already imported from this URL, if there is one.
 */
function davidson_existing_attachment(string $url): ?int
{
    $found = get_posts([
        'post_type'   => 'attachment',
        'post_status' => 'any',
        'numberposts' => 1,
        'fields'      => 'ids',
        'meta_key'    => 'davidson_source_url',
        'meta_value'  => $url,
    ]);
    return $found ? (int) $found[0] : null;
}

/**
 * The name to store an image under, short enough for MySQL.
 *
 * wp_posts.guid is varchar(255) and holds the full upload URL: the site
 * address, the /wp-content/uploads/YYYY/MM/ path and this name. Two of the
 * Prize's images carry studio credits long enough to pass that, and
 * wp_insert_attachment then fails with "Could not insert attachment into the
 * database", which is a truncation refused rather than anything about the
 * file.
 *
 * It took a real host to find. SQLite does not enforce a varchar length, so
 * every one of these imported cleanly against the development database and
 * only MySQL rejected them.
 *
 * The cap is on the name alone rather than the whole URL because the URL is
 * not knowable here: the same library gets served from a staging subdomain
 * now and the live domain later, and a name that just fits one would fail on
 * the other. 100 bytes leaves room for the longest host this is likely to
 * meet, and for the -2048x1021.webp that the generated sizes append.
 *
 * Truncation can make two names in one project identical, so a short hash of
 * the source URL goes on the end. wp_unique_filename would otherwise add -1
 * and -2 in whatever order the queue happened to run, which would mean the
 * same image landing under a different name on a reimport.
 */
function davidson_upload_name(string $slug, string $name): string
{
    $cap = 100;
    $full = $slug . '-' . $name;
    if (strlen($full) <= $cap) {
        return $full;
    }

    $ext = pathinfo($name, PATHINFO_EXTENSION);
    $tail = ($ext !== '' ? '.' . $ext : '');
    $mark = '-' . substr(hash('sha256', $name), 0, 6);
    $keep = $cap - strlen($slug) - 1 - strlen($mark) - strlen($tail);

    // A slug long enough to leave no room is kept whole and simply marked:
    // better an over-long name than one that says nothing about its project.
    if ($keep < 8) {
        return $slug . $mark . $tail;
    }

    $stem = pathinfo($name, PATHINFO_FILENAME);
    return $slug . '-' . substr($stem, 0, $keep) . $mark . $tail;
}

/**
 * Fetch one image into the media library and attach it to $post_id.
 *
 * @return int|WP_Error attachment id
 */
function davidson_sideload(string $url, int $post_id, string $alt)
{
    $existing = davidson_existing_attachment($url);
    if ($existing) {
        return $existing;
    }

    $tmp = download_url($url, 120);
    if (is_wp_error($tmp)) {
        return $tmp;
    }

    // Craft serves these from paths like /media/large-images/<slug>/_large/
    // <file>, so the basename alone is not unique across projects. Prefix it
    // with the project slug to keep uploads distinct.
    $slug = get_post_field('post_name', $post_id);
    $name = basename(parse_url($url, PHP_URL_PATH) ?: 'image');
    $file = ['name' => davidson_upload_name($slug, $name), 'tmp_name' => $tmp];

    $id = media_handle_sideload($file, $post_id, null);
    if (is_wp_error($id)) {
        @unlink($tmp);
        return $id;
    }

    update_post_meta((int) $id, 'davidson_source_url', $url);
    if ($alt !== '') {
        update_post_meta((int) $id, '_wp_attachment_image_alt', $alt);
    }
    return (int) $id;
}

$posts = get_posts([
    'post_type'   => ['project', 'post'],
    'post_status' => 'any',
    'numberposts' => -1,
    'meta_key'    => 'pending_images',
]);

$done = 0;
$skipped = 0;
$failed = [];
$bytes = 0;
$postsHandled = 0;

foreach ($posts as $post) {
    $urls = davidson_meta_list((int) $post->ID, 'pending_images');
    if (!$urls) {
        continue;
    }

    $studio = (string) get_post_meta((int) $post->ID, 'studio', true);
    // A placeholder, not a description: it says which project the image
    // belongs to so a screen reader user is not left with nothing, and it is
    // flagged for a human pass. The live site ships no alt text at all.
    $alt = trim($post->post_title . ($studio !== '' ? ' by ' . $studio : ''));

    $attached = [];
    foreach ($urls as $i => $url) {
        if ($limit && $done >= $limit) {
            break 2;
        }
        if (!is_string($url) || $url === '') {
            continue;
        }

        if ($dryRun) {
            $done++;
            continue;
        }

        if (davidson_existing_attachment($url)) {
            $skipped++;
            $attached[] = davidson_existing_attachment($url);
            continue;
        }

        $id = davidson_sideload($url, (int) $post->ID, $alt);
        if (is_wp_error($id)) {
            $failed[] = ['url' => $url, 'why' => $id->get_error_message()];
            continue;
        }

        $path = get_attached_file($id);
        if ($path && is_file($path)) {
            $bytes += (int) filesize($path);
        }
        $attached[] = $id;
        $done++;

        if ($done % 25 === 0) {
            fwrite(STDERR, sprintf("  %d imported, %.0f MB\n", $done, $bytes / 1048576));
        }
    }

    // The first image is the one the live page uses as its hero.
    if (!$dryRun && $attached && !has_post_thumbnail((int) $post->ID)) {
        set_post_thumbnail((int) $post->ID, (int) $attached[0]);
    }
    $postsHandled++;
}

printf(
    "%s  posts %d  imported %d  already there %d  failed %d  %.0f MB\n",
    $dryRun ? 'DRY RUN' : 'DONE',
    $postsHandled,
    $done,
    $skipped,
    count($failed),
    $bytes / 1048576
);

foreach (array_slice($failed, 0, 10) as $f) {
    fwrite(STDERR, "  FAILED {$f['url']}: {$f['why']}\n");
}
if (count($failed) > 10) {
    fwrite(STDERR, '  ... and ' . (count($failed) - 10) . " more\n");
}
