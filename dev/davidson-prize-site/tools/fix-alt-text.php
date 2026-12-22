<?php
/**
 * Set honest alt text on the imported images, and flag what a person still
 * has to write.
 *
 * Usage:  php tools/fix-alt-text.php <wordpress-dir> [--dry-run]
 *
 * The sideloader gives every image of a project the same placeholder, which is
 * worse than it sounds: a screen reader user hears "PLAYDECK by R.U.A Studio"
 * four times in a row and learns nothing about any of the four. This corrects
 * that:
 *
 *   the hero image   keeps the project placeholder, which is genuine
 *                    orientation: it says what the picture is of
 *   the rest         get alt="" and a davidson_alt_needed flag
 *
 * Nothing here invents a description. These are architectural visualisations
 * and no useful alt text can be derived from a filename, so the images that
 * carry information are counted and listed for an editor rather than filled
 * with text that sounds right and says nothing.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    exit("CLI only\n");
}

$wpPath = $argv[1] ?? null;
$dryRun = in_array('--dry-run', $argv, true);

if (!$wpPath || !is_file("$wpPath/wp-load.php")) {
    exit("usage: php fix-alt-text.php <wordpress-dir> [--dry-run]\n");
}

$_SERVER['HTTP_HOST'] = 'localhost';
$_SERVER['REQUEST_URI'] = '/';
$_SERVER['REQUEST_METHOD'] = 'GET';
require_once "$wpPath/wp-load.php";

$posts = get_posts([
    'post_type'   => ['project', 'post'],
    'post_status' => 'any',
    'numberposts' => -1,
]);

$heroes = 0;
$flagged = 0;
$worklist = [];

foreach ($posts as $post) {
    $thumb = (int) get_post_thumbnail_id((int) $post->ID);
    $images = get_attached_media('image', (int) $post->ID);
    if (!$images) {
        continue;
    }

    $studio = (string) get_post_meta((int) $post->ID, 'studio', true);
    $hero_alt = trim($post->post_title . ($studio !== '' ? ' by ' . $studio : ''));

    foreach ($images as $image) {
        $id = (int) $image->ID;
        if ($id === $thumb) {
            if (!$dryRun) {
                update_post_meta($id, '_wp_attachment_image_alt', $hero_alt);
                delete_post_meta($id, 'davidson_alt_needed');
            }
            $heroes++;
            continue;
        }

        if (!$dryRun) {
            update_post_meta($id, '_wp_attachment_image_alt', '');
            update_post_meta($id, 'davidson_alt_needed', 1);
        }
        $flagged++;
        $worklist[] = sprintf(
            '%s,%d,%s,%s',
            $post->post_type,
            $id,
            str_replace(',', ' ', $post->post_title),
            basename((string) get_attached_file($id))
        );
    }
}

printf(
    "%s  hero images described %d  images flagged for a person %d\n",
    $dryRun ? 'DRY RUN' : 'DONE',
    $heroes,
    $flagged
);

if (!$dryRun && $worklist) {
    // Written into docs, not the code folder: it is a worklist for a person.
    $out = dirname(dirname(__DIR__)) . '/../docs/davidson-prize-site/alt-text-worklist.csv';
    file_put_contents($out, "post_type,attachment_id,post_title,file\n" . implode("\n", $worklist) . "\n");
    echo "worklist written to $out\n";
}
