<?php

/**
 * Create the standing pages, and the primary menu that links to them.
 *
 * Usage: php import-pages.php [wordpress-dir] [pages.json] [--dry-run]
 *
 * Two gaps on the first real deploy sat here. The pages outside the project
 * and story listings were never imported, so the brief, the FAQ, the
 * biography and both policies returned 404 while every footer linked to them.
 * And no menu had been created or assigned, so the header rendered with no
 * links at all.
 *
 * Both are made here rather than left as instructions, because both are the
 * sort of step that is easy to read past and impossible to notice from the
 * import's own output.
 *
 * Idempotent: a page is matched on its slug and updated rather than
 * duplicated, and a menu already assigned to the primary location is left
 * exactly as it is, so an editor's changes survive a re-run.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli' && !defined('DAVIDSON_IMPORT_RUNNER')) {
    exit("This script runs on the command line only.\n");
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

$argv = $_SERVER['argv'];
$dry = in_array('--dry-run', $argv, true);
$args = array_values(array_filter(array_slice($argv, 1), static fn($a) => $a[0] !== '-'));

$wpPath = $args[0] ?? davidson_default_wp_dir();
$jsonPath = $args[1] ?? (__DIR__ . '/pages.json');

if ($wpPath === '') {
    exit("Could not find WordPress. Pass its directory: php import-pages.php <wordpress-dir>\n");
}

require_once "$wpPath/wp-load.php";

$pages = json_decode((string) file_get_contents($jsonPath), true, 512, JSON_THROW_ON_ERROR);

$made = 0;
$updated = 0;
$ids = [];

foreach ($pages as $page) {
    $slug = (string) $page['slug'];
    $existing = get_page_by_path($slug);

    $data = [
        'post_type'    => 'page',
        'post_name'    => $slug,
        'post_title'   => (string) $page['title'],
        'post_content' => (string) $page['html'],
        'post_status'  => 'publish',
    ];

    if ($existing) {
        $data['ID'] = $existing->ID;
        if (!$dry) {
            wp_update_post($data);
        }
        $ids[$slug] = $existing->ID;
        $updated++;
    } else {
        if ($dry) {
            $ids[$slug] = 0;
        } else {
            $id = wp_insert_post($data, true);
            if (is_wp_error($id)) {
                echo "  FAILED $slug: ", $id->get_error_message(), "\n";
                continue;
            }
            $ids[$slug] = (int) $id;
            if ($page['images']) {
                update_post_meta((int) $id, 'pending_images', $page['images']);
            }
        }
        $made++;
    }
}

// The menu is only built when the location is empty. Rebuilding one that is
// already there would quietly undo whatever an editor had arranged.
$menuMade = 'left alone';
$locations = get_nav_menu_locations();

if (empty($locations['primary'])) {
    $items = [
        ['title' => '2026 Theme', 'slug' => 'the-prize'],
        ['title' => 'Results',    'url'  => get_post_type_archive_link('prize_year') ?: home_url('/results/')],
        ['title' => 'Stories',    'id'   => (int) get_option('page_for_posts')],
        ['title' => 'About us',   'slug' => 'about-alan'],
    ];

    if (!$dry) {
        // A menu named Primary can already exist while no location points at
        // it, which is exactly the state a half-finished setup leaves behind.
        // wp_create_nav_menu refuses a duplicate name, and an earlier version
        // of this script took that refusal for success and reported a menu it
        // had not made.
        $existingMenu = wp_get_nav_menu_object('Primary');
        $menuId = $existingMenu ? $existingMenu->term_id : wp_create_nav_menu('Primary');

        if (is_wp_error($menuId)) {
            $menuMade = 'could not be created: ' . $menuId->get_error_message();
        } else {
            $alreadyHas = (bool) wp_get_nav_menu_items((int) $menuId);
            foreach ($alreadyHas ? [] : $items as $item) {
                $args = ['menu-item-title' => $item['title'], 'menu-item-status' => 'publish'];
                $pageId = $item['id'] ?? ($ids[$item['slug'] ?? ''] ?? 0);

                if ($pageId) {
                    $args['menu-item-object']    = 'page';
                    $args['menu-item-object-id'] = $pageId;
                    $args['menu-item-type']      = 'post_type';
                } else {
                    $args['menu-item-url']  = $item['url'] ?? home_url('/');
                    $args['menu-item-type'] = 'custom';
                }

                wp_update_nav_menu_item((int) $menuId, 0, $args);
            }

            $locations['primary'] = (int) $menuId;
            set_theme_mod('nav_menu_locations', $locations);

            $count = count(wp_get_nav_menu_items((int) $menuId) ?: []);
            $menuMade = $alreadyHas
                ? sprintf('existing menu assigned, %d items', $count)
                : sprintf('created and assigned, %d items', $count);
        }
    } else {
        $menuMade = 'would create and assign';
    }
}

// Without these the front page renders as the blog index and /stories/ is a
// 404, whatever the content import did.
$reading = 'already set';

if (get_option('show_on_front') !== 'page' || !get_option('page_on_front')) {
    if (!$dry) {
        $home = get_page_by_path('home') ?: get_post(wp_insert_post([
            'post_type' => 'page', 'post_title' => 'Home', 'post_name' => 'home', 'post_status' => 'publish',
        ]));
        $stories = get_page_by_path('stories') ?: get_post(wp_insert_post([
            'post_type' => 'page', 'post_title' => 'Stories', 'post_name' => 'stories', 'post_status' => 'publish',
        ]));
        update_option('show_on_front', 'page');
        update_option('page_on_front', $home->ID);
        update_option('page_for_posts', $stories->ID);
    }
    $reading = $dry ? 'would set front page and posts page' : 'front page and posts page set';
}

if (!$dry) {
    flush_rewrite_rules(false);
}


// The footer's own menu. Pointing the footer location at the primary menu, as
// an earlier version of this did, put a second copy of the main navigation
// down there and left out everything the live footer actually carries: the
// contact address, the three policy pages and the agency credit. Two of the
// five point off the site, which a menu handles and a page list does not.
// WordPress ships a sample post, and it shows up on the stories index as a
// card among the real ones. It is only moved to the trash, and only while it
// still looks untouched: same slug, same title, and never edited since it was
// created. Anyone who has written over it keeps their work, and anyone who
// wanted it back can take it out of the trash.
$sample = get_page_by_path('hello-world', OBJECT, 'post');
$sampleGone = 'not found';

if ($sample instanceof WP_Post) {
    $untouched = $sample->post_title === 'Hello world!'
        && $sample->post_status === 'publish'
        && $sample->post_modified_gmt === $sample->post_date_gmt;

    if (!$untouched) {
        $sampleGone = 'left alone, it has been edited';
    } elseif ($dry) {
        $sampleGone = 'would be trashed';
    } else {
        $sampleGone = wp_trash_post($sample->ID) ? 'trashed' : 'could not be trashed';
    }
}

$footerMade = 'left alone';

// Also when the footer location still points at the primary menu, which is
// what an earlier run of this script set. On an install in that state the
// location is not empty, so testing only for empty would have skipped the
// whole block and left the footer showing a second copy of the main
// navigation, which is the fault this is here to correct.
$locations = get_nav_menu_locations();
$footerIsPrimary = !empty($locations['footer'])
    && !empty($locations['primary'])
    && (int) $locations['footer'] === (int) $locations['primary'];

if (empty($locations['footer']) || $footerIsPrimary) {
    $footerItems = [
        ['title' => 'hello@thedavidsonprize.com', 'url' => 'mailto:hello@thedavidsonprize.com'],
        ['title' => 'Terms & Conditions', 'slug' => 'terms-and-conditions'],
        ['title' => 'FAQ',                'slug' => 'faq'],
        ['title' => 'Privacy Policy',     'slug' => 'privacy-policy'],
        ['title' => 'Website by DNCO',    'url'  => 'https://dnco.com'],
    ];

    if (!$dry) {
        $existingFooter = wp_get_nav_menu_object('Footer');
        $footerId = $existingFooter ? $existingFooter->term_id : wp_create_nav_menu('Footer');

        if (is_wp_error($footerId)) {
            $footerMade = 'could not be created: ' . $footerId->get_error_message();
        } else {
            $footerHas = (bool) wp_get_nav_menu_items((int) $footerId);
            foreach ($footerHas ? [] : $footerItems as $item) {
                $args = ['menu-item-title' => $item['title'], 'menu-item-status' => 'publish'];
                $pageId = $ids[$item['slug'] ?? ''] ?? 0;

                if ($pageId) {
                    $args['menu-item-object']    = 'page';
                    $args['menu-item-object-id'] = $pageId;
                    $args['menu-item-type']      = 'post_type';
                } else {
                    $args['menu-item-url']  = $item['url'];
                    $args['menu-item-type'] = 'custom';
                }

                wp_update_nav_menu_item((int) $footerId, 0, $args);
            }

            $locations = get_nav_menu_locations();
            $locations['footer'] = (int) $footerId;
            set_theme_mod('nav_menu_locations', $locations);

            $footerMade = sprintf(
                '%s, %d items%s',
                $footerHas ? 'existing menu assigned' : 'created and assigned',
                count(wp_get_nav_menu_items((int) $footerId) ?: []),
                $footerIsPrimary ? ' (was showing the main navigation)' : ''
            );
        }
    } else {
        $footerMade = 'would create and assign';
    }
}

printf(
    "%s  pages created %d  updated %d  menu: %s  footer menu: %s  reading: %s  sample post: %s\n",
    $dry ? 'DRY RUN' : 'DONE',
    $made,
    $updated,
    $menuMade,
    $footerMade,
    $reading,
    $sampleGone
);
