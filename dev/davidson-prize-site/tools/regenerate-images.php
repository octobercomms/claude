<?php
/**
 * Rebuild every attachment's resized images.
 *
 * Usage:  php tools/regenerate-images.php <wordpress-dir> [--limit=N]
 *
 * Needed after the output format changes: WordPress only applies
 * image_editor_output_format when it generates a size, so images already in
 * the library keep whatever format they were made in. Deletes the old files
 * as it goes, otherwise the superseded PNGs sit in uploads for good.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    exit("CLI only\n");
}

$wpPath = $argv[1] ?? null;
$limit = 0;
foreach ($argv as $arg) {
    if (str_starts_with($arg, '--limit=')) {
        $limit = (int) substr($arg, 8);
    }
}
if (!$wpPath || !is_file("$wpPath/wp-load.php")) {
    exit("usage: php regenerate-images.php <wordpress-dir> [--limit=N]\n");
}

$_SERVER['HTTP_HOST'] = 'localhost';
$_SERVER['REQUEST_URI'] = '/';
$_SERVER['REQUEST_METHOD'] = 'GET';
require_once "$wpPath/wp-load.php";
require_once ABSPATH . 'wp-admin/includes/image.php';

$ids = get_posts([
    'post_type'      => 'attachment',
    'post_mime_type' => 'image',
    'post_status'    => 'any',
    'numberposts'    => $limit ?: -1,
    'fields'         => 'ids',
]);

$before = 0;
$after = 0;
$done = 0;
$failed = 0;

foreach ($ids as $id) {
    $file = get_attached_file((int) $id);
    if (!$file || !is_file($file)) {
        $failed++;
        continue;
    }
    $dir = dirname($file);

    // Measure and remove what is there now.
    $old = wp_get_attachment_metadata((int) $id);
    foreach (($old['sizes'] ?? []) as $size) {
        $path = $dir . '/' . $size['file'];
        if (is_file($path)) {
            $before += (int) filesize($path);
            @unlink($path);
        }
    }

    $meta = wp_generate_attachment_metadata((int) $id, $file);
    if (is_wp_error($meta) || !$meta) {
        $failed++;
        continue;
    }
    wp_update_attachment_metadata((int) $id, $meta);

    foreach (($meta['sizes'] ?? []) as $size) {
        $path = $dir . '/' . $size['file'];
        if (is_file($path)) {
            $after += (int) filesize($path);
        }
    }

    $done++;
    if ($done % 25 === 0) {
        fwrite(STDERR, sprintf("  %d/%d  %.0f MB -> %.0f MB\n", $done, count($ids), $before / 1048576, $after / 1048576));
    }
}

printf(
    "DONE  attachments %d  failed %d  generated sizes %.0f MB -> %.0f MB  (%.1fx smaller)\n",
    $done,
    $failed,
    $before / 1048576,
    $after / 1048576,
    $after > 0 ? $before / $after : 0
);
