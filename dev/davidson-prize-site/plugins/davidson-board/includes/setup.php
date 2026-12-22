<?php
/**
 * The pages the board needs.
 *
 * Created on activation and remembered by id, not by slug, so the Foundation
 * can rename them, move them under a parent, or rewrite their wording and the
 * board still finds them. Deleting one in WordPress and activating again
 * makes a fresh one rather than resurrecting the old.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

const DAVIDSON_PAGES = [
    'board' => [
        'title'   => 'Collaborators',
        'slug'    => 'collaborators',
        'content' => "<!-- wp:paragraph --><p>Architects, film-makers, writers, researchers and "
                   . "others looking to form a team for the Prize. Search by what you need, and "
                   . "get in touch through the board.</p><!-- /wp:paragraph -->\n\n"
                   . '<!-- wp:shortcode -->[davidson_board]<!-- /wp:shortcode -->',
    ],
    'signup' => [
        'title'   => 'Join the board',
        'slug'    => 'collaborators/join',
        'content' => '<!-- wp:shortcode -->[davidson_signup]<!-- /wp:shortcode -->',
    ],
    'signin' => [
        'title'   => 'Sign in',
        'slug'    => 'collaborators/sign-in',
        'content' => '<!-- wp:shortcode -->[davidson_signin]<!-- /wp:shortcode -->',
    ],
    'teams' => [
        'title'   => 'Teams',
        'slug'    => 'collaborators/teams',
        'content' => "<!-- wp:paragraph --><p>Teams forming for this year's Prize, and what "
                   . "they are still looking for. Every entry needs an architect registered "
                   . "with ARB or RIAI.</p><!-- /wp:paragraph -->\n\n"
                   . '<!-- wp:shortcode -->[davidson_teams]<!-- /wp:shortcode -->',
    ],
    'card' => [
        'title'   => 'Your card',
        'slug'    => 'collaborators/your-card',
        'content' => '<!-- wp:shortcode -->[davidson_card]<!-- /wp:shortcode -->',
    ],
];

function davidson_create_pages(): void
{
    $pages = (array) get_option('davidson_board_pages', []);

    foreach (DAVIDSON_PAGES as $role => $spec) {
        // An id already stored and still pointing at a live page is left
        // alone, whatever has been done to its title or slug since.
        if (!empty($pages[$role])) {
            $existing = get_post((int) $pages[$role]);
            if ($existing && $existing->post_status !== 'trash') {
                continue;
            }
        }

        $parts = explode('/', $spec['slug']);
        $slug = array_pop($parts);
        $parent = 0;
        if ($parts) {
            $parent_page = get_page_by_path(implode('/', $parts));
            $parent = $parent_page ? (int) $parent_page->ID : 0;
        }

        $id = wp_insert_post([
            'post_type'    => 'page',
            'post_status'  => 'publish',
            'post_title'   => $spec['title'],
            'post_name'    => $slug,
            'post_parent'  => $parent,
            'post_content' => $spec['content'],
        ]);

        if (!is_wp_error($id)) {
            $pages[$role] = (int) $id;
        }
    }

    update_option('davidson_board_pages', $pages);

    // The pages are made parent-first, and the children need the parent's id,
    // so the board page has to exist before the three under it. Running the
    // loop twice is simpler than ordering it and costs nothing: the second
    // pass skips everything already made.
    static $second = false;
    if (!$second) {
        $second = true;
        davidson_create_pages();
    }
}

/**
 * Keep the board's pages out of search results and sitemaps.
 *
 * Sign-in, join and your-card have nothing to offer a search engine, and a
 * cached sign-in page is worse than useless. The board itself stays indexed:
 * that one is the point.
 */
function davidson_noindex_board_pages(): void
{
    if (!is_page()) {
        return;
    }
    $pages = (array) get_option('davidson_board_pages', []);
    $private = array_filter([
        $pages['signup'] ?? 0,
        $pages['signin'] ?? 0,
        $pages['card'] ?? 0,
    ]);

    if (in_array(get_queried_object_id(), array_map('intval', $private), true)) {
        add_filter('wp_robots', 'wp_robots_no_robots');
    }
}
add_action('template_redirect', 'davidson_noindex_board_pages', 3);

add_filter('wp_sitemaps_posts_query_args', static function (array $args, string $type): array {
    if ($type !== 'page') {
        return $args;
    }
    $pages = (array) get_option('davidson_board_pages', []);
    $args['post__not_in'] = array_merge(
        (array) ($args['post__not_in'] ?? []),
        array_filter(array_map('intval', [
            $pages['signup'] ?? 0,
            $pages['signin'] ?? 0,
            $pages['card'] ?? 0,
        ]))
    );
    return $args;
}, 10, 2);
