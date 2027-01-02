<?php
/**
 * Imports the homepage's standing content from home.json.
 *
 * Usage: php import-home.php [wordpress-dir] [home.json] [--dry-run]
 *
 * Three jobs, each idempotent:
 *
 *  - the homepage's own text (hero headline, the intro panel, the About band,
 *    the newsletter wording) into one option the Customiser edits, so Caro can
 *    change it without a developer;
 *  - the two full-bleed images into the media library;
 *  - each judge's biography into that judge's own post, because a biography
 *    belongs to the person rather than to one year's seat.
 *
 * Run it after import-years.php, which creates the judge posts this matches.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli' && !defined('DAVIDSON_IMPORT_RUNNER')) {
    exit("CLI only\n");
}

/**
 * Both arguments are optional.
 *
 * Left out, the WordPress directory is taken to be public_html beside this
 * script's own folder, and the JSON file to sit next to the script. That is
 * exactly how this is deployed, and it matters because the control panel this
 * is run from has one single-line field for the whole command: spelling out
 * two absolute paths made it long enough to be awkward to check and to paste,
 * and a typo in either only shows up as a usage message.
 */
function davidson_default_wp_dir(): string
{
    foreach ([dirname(__DIR__) . '/public_html', dirname(__DIR__)] as $candidate) {
        if (is_file($candidate . '/wp-load.php')) {
            return $candidate;
        }
    }

    return '';
}

// Flags are filtered out first. Reading $argv[1] straight took "--dry-run" for
// the WordPress directory as soon as the paths became optional, and the script
// then looked for wp-load.php inside a flag.
$positional = array_values(array_filter(
    array_slice($argv, 1),
    static fn (string $a): bool => $a !== '' && $a[0] !== '-'
));

$wpDir = $positional[0] ?? davidson_default_wp_dir();
$jsonPath = $positional[1] ?? (__DIR__ . '/home.json');
$dryRun = in_array('--dry-run', $argv, true);

if ($wpDir === '' || $jsonPath === '') {
    exit("Could not find WordPress. Pass its directory: php import-home.php <wordpress-dir>\n");
}
if (!is_file($wpDir . '/wp-load.php')) {
    exit("No wp-load.php in {$wpDir}\n");
}
if (!is_file($jsonPath)) {
    exit("No such file: {$jsonPath}\n");
}

require $wpDir . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/file.php';
require_once ABSPATH . 'wp-admin/includes/media.php';
require_once ABSPATH . 'wp-admin/includes/image.php';

$data = json_decode((string) file_get_contents($jsonPath), true);
if (!is_array($data)) {
    exit("Could not read {$jsonPath}\n");
}

/**
 * A name reduced to the letters in it, for matching across the two sources.
 *
 * home.json takes the name from the heading, which is upper-case and, for the
 * advisor, carries the words "EXPERT ADVISOR" and a dash in front of it.
 * years.json holds the plain name. Neither is wrong, so compare what is left
 * once the decoration is gone.
 */
function davidson_name_key(string $name): string
{
    $name = preg_replace('/^.*?EXPERT\s+ADVISOR\s*[-–—:]*\s*/iu', '', $name) ?? $name;

    return strtolower(preg_replace('/[^\p{L}]+/u', '', $name) ?? '');
}

/**
 * Caps a stored filename the way import-images.php does.
 *
 * wp_posts.guid is varchar(255) on MySQL and holds the whole upload URL, so a
 * long original name fails to insert on the real host while passing on SQLite,
 * which does not enforce the width.
 */
/**
 * Give an attachment its alt text, where the live page offers one.
 *
 * Without this the theme fell back to the stored title, which for anything
 * sideloaded is the upload's own name, so a screen reader read out
 * "home-feature" and "home-about" for the two largest images on the page.
 * An image the live page gives no words for keeps an empty alt, which is
 * passed over, rather than being handed a field slug to announce.
 */
function davidson_set_alt(int $attachment_id, string $alt): void
{
    $alt = trim(wp_strip_all_tags($alt));
    if ($attachment_id <= 0 || $alt === '') {
        return;
    }

    update_post_meta($attachment_id, '_wp_attachment_image_alt', $alt);
    wp_update_post(['ID' => $attachment_id, 'post_excerpt' => $alt]);
}

function davidson_home_upload_name(string $prefix, string $name): string
{
    $cap = 100;
    $full = $prefix . '-' . $name;
    if (strlen($full) <= $cap) {
        return $full;
    }
    $ext = pathinfo($name, PATHINFO_EXTENSION);
    $tail = ($ext !== '' ? '.' . $ext : '');
    $mark = '-' . substr(hash('sha256', $name), 0, 6);
    $keep = $cap - strlen($prefix) - 1 - strlen($mark) - strlen($tail);
    if ($keep < 8) {
        return $prefix . $mark . $tail;
    }

    return $prefix . '-' . substr(pathinfo($name, PATHINFO_FILENAME), 0, $keep) . $mark . $tail;
}

/**
 * Puts a remote image in the media library once, returning its attachment id.
 */
function davidson_sideload(string $url, string $prefix, string $alt, bool $dryRun): int
{
    if ($url === '') {
        return 0;
    }

    $existing = get_posts([
        'post_type'   => 'attachment',
        'post_status' => 'any',
        'numberposts' => 1,
        'fields'      => 'ids',
        'meta_key'    => 'davidson_source_url',
        'meta_value'  => $url,
    ]);
    if ($existing) {
        return (int) $existing[0];
    }
    if ($dryRun) {
        return 0;
    }

    $tmp = download_url($url, 90);
    if (is_wp_error($tmp)) {
        fwrite(STDERR, "  could not fetch {$url}: " . $tmp->get_error_message() . "\n");

        return 0;
    }

    $name = rawurldecode(basename((string) parse_url($url, PHP_URL_PATH)));
    $name = preg_replace('/[^A-Za-z0-9._-]+/', '-', $name) ?? $name;

    $id = media_handle_sideload(
        ['name' => davidson_home_upload_name($prefix, $name), 'tmp_name' => $tmp],
        0,
        null,
        ['post_title' => $alt !== '' ? $alt : $prefix]
    );

    if (!is_wp_error($id)) {
        davidson_set_alt((int) $id, $alt);
    }

    if (is_wp_error($id)) {
        @unlink($tmp);
        fwrite(STDERR, "  could not store {$url}: " . $id->get_error_message() . "\n");

        return 0;
    }

    update_post_meta((int) $id, 'davidson_source_url', $url);
    if ($alt !== '') {
        update_post_meta((int) $id, '_wp_attachment_image_alt', $alt);
    }

    return (int) $id;
}

$images = 0;
$heroImage = 0;
$aboutImage = 0;

if (!empty($data['heroImage']['src'])) {
    $heroImage = davidson_sideload(
        (string) $data['heroImage']['src'],
        'home-feature',
        (string) ($data['heroImage']['alt'] ?? ''),
        $dryRun
    );
    $images += $heroImage ? 1 : 0;
}
if (!empty($data['about']['image']['src'])) {
    $aboutImage = davidson_sideload(
        (string) $data['about']['image']['src'],
        'home-about',
        (string) ($data['about']['image']['alt'] ?? ''),
        $dryRun
    );
    $images += $aboutImage ? 1 : 0;
}

$home = [
    'hero_heading'       => (string) ($data['hero']['heading'] ?? ''),
    'intro_paragraphs'   => array_values(array_filter((array) ($data['intro']['paragraphs'] ?? []))),
    'intro_button_text'  => (string) ($data['intro']['button']['text'] ?? ''),
    'intro_button_url'   => (string) ($data['intro']['button']['href'] ?? ''),
    'theme_button_text'  => (string) ($data['theme']['button']['text'] ?? ''),
    'feature_image'      => $heroImage,
    'feature_caption'    => (string) ($data['heroImage']['caption'] ?? ''),
    'judges_heading'     => (string) ($data['judgesHeading'] ?? 'Judges'),
    'stories_heading'    => (string) ($data['storiesHeading'] ?? 'Latest stories'),
    'about_heading'      => (string) ($data['about']['heading'] ?? ''),
    'about_paragraphs'   => array_values(array_filter((array) ($data['about']['paragraphs'] ?? []))),
    'about_button_text'  => (string) ($data['about']['button']['text'] ?? ''),
    'about_button_url'   => (string) ($data['about']['button']['href'] ?? ''),
    'about_image'        => $aboutImage,
    'about_caption'      => (string) ($data['about']['image']['caption'] ?? ''),
    'newsletter_heading' => (string) ($data['newsletter']['heading'] ?? ''),
    'newsletter_heading_mobile' => (string) ($data['newsletter']['headingMobile'] ?? ''),
    'newsletter_blurb'   => (string) ($data['newsletter']['blurb'] ?? ''),
    'newsletter_placeholder' => (string) ($data['newsletter']['placeholder'] ?? 'Email Address'),
    'newsletter_honeypot' => (string) ($data['newsletter']['honeypot'] ?? ''),
    'newsletter_submit'  => (string) ($data['newsletter']['submit'] ?? 'Submit'),
];

// A button on live points at the live domain. Keep only the path, so the link
// stays inside whichever host this install is served from.
// A link to a page of this site is reduced to its path, so it keeps working
// on whichever host serves the install: staging, production, or a local copy.
// A link anywhere else is left whole. Stripping the host off every link sent
// the home page's main call to action, which points at a Mailchimp signup, to
// a path on the prize's own domain, where it answered with a 404.
$own_hosts = ['thedavidsonprize.com', 'www.thedavidsonprize.com'];
foreach (['intro_button_url', 'about_button_url'] as $key) {
    $host = strtolower((string) parse_url($home[$key], PHP_URL_HOST));
    if ($host !== '' && !in_array($host, $own_hosts, true)) {
        continue;
    }

    $path = (string) parse_url($home[$key], PHP_URL_PATH);
    $home[$key] = $path !== '' ? $path : $home[$key];
}

// Merged over what is already stored rather than written over it. The import
// owns the keys it builds above and nothing else, and the settings screen has
// fields this file never touches: the hero video, the footer's charity line.
// Replacing the whole row wiped those every time anyone ran an import, so a
// video chosen in the Customiser would vanish at the next content update with
// nothing to say it had.
$home = array_merge((array) get_option('davidson_home', []), $home);

if (!$dryRun) {
    update_option('davidson_home', $home, false);
}

$bios = 0;
$missed = [];

foreach ((array) ($data['judges'] ?? []) as $person) {
    $name = (string) ($person['name'] ?? '');
    $bio = (array) ($person['bio'] ?? []);
    if ($name === '' || !$bio) {
        continue;
    }

    $key = davidson_name_key($name);
    $match = 0;
    foreach (get_posts(['post_type' => 'judge', 'post_status' => 'any', 'numberposts' => -1]) as $post) {
        if (davidson_name_key($post->post_title) === $key) {
            $match = (int) $post->ID;
            break;
        }
    }

    if (!$match) {
        $missed[] = $name;
        continue;
    }

    $content = '';
    foreach ($bio as $paragraph) {
        $content .= '<!-- wp:paragraph --><p>' . wp_kses_post((string) $paragraph) . '</p><!-- /wp:paragraph -->' . "\n\n";
    }
    $content = trim($content);

    $current = get_post_field('post_content', $match);
    if (trim((string) $current) === $content) {
        continue;
    }

    if (!$dryRun) {
        wp_update_post(['ID' => $match, 'post_content' => $content]);
    }
    $bios++;
}

// The list the footer form posts to. It lives in its own option because the
// board's settings screen reads it too, and it is stored only when it is not
// already set, so a list entered by hand is never overwritten by an import.
$action = (string) ($data['newsletter']['action'] ?? '');
if ($action !== '' && (string) get_option('davidson_mailchimp_action', '') === '') {
    update_option('davidson_mailchimp_action', esc_url_raw($action));
}

// Images already in the library are given their alt text too, since the
// sideload above is skipped once they are there.
foreach ([['feature_image', 'feature_caption'], ['about_image', 'about_caption']] as [$image_key, $caption_key]) {
    davidson_set_alt((int) ($home[$image_key] ?? 0), (string) ($home[$caption_key] ?? ''));
}

printf(
    "%s  images %d  bios %d  judges unmatched %d%s\n",
    $dryRun ? 'DRY RUN' : 'DONE',
    $images,
    $bios,
    count($missed),
    $missed ? '  (' . implode(', ', $missed) . ')' : ''
);
