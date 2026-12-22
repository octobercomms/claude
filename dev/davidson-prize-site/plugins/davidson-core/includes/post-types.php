<?php
/**
 * Post types.
 *
 * The shape follows what the live Craft site actually holds, counted on
 * 22 December 2026: 96 projects across six years, 34 stories, about 25 unique
 * judges across roughly 36 appearances, and one set of prize details per year.
 *
 * The important decision is that prize_year is the spine. On the Craft site the
 * theme, the jury, the prize values and the deadline are typed again on every
 * page that mentions them, which is why the 2021 finalists were still on the
 * homepage in 2026. Here each of those facts is entered once, on the year, and
 * every page that needs it reads it from there.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

function davidson_register_post_types(): void
{
    register_post_type('prize_year', [
        'label'        => 'Prize Years',
        'labels'       => davidson_labels('Prize Year', 'Prize Years'),
        'public'       => true,
        'has_archive'  => 'results',
        'menu_icon'    => 'dashicons-awards',
        'menu_position' => 20,
        'supports'     => ['title', 'editor', 'thumbnail', 'revisions'],
        'rewrite'      => ['slug' => 'results', 'with_front' => false],
        'show_in_rest' => true,
    ]);

    // Projects sit under their year: /awards/2026/playdeck, matching the live
    // URLs so every existing link and citation keeps working.
    register_post_type('project', [
        'label'        => 'Projects',
        'labels'       => davidson_labels('Project', 'Projects'),
        'public'       => true,
        'has_archive'  => 'awards',
        'menu_icon'    => 'dashicons-portfolio',
        'menu_position' => 21,
        'supports'     => ['title', 'editor', 'thumbnail', 'excerpt', 'revisions'],
        'rewrite'      => ['slug' => 'awards/%prize_year%', 'with_front' => false],
        'show_in_rest' => true,
    ]);

    register_post_type('judge', [
        'label'        => 'Judges',
        'labels'       => davidson_labels('Judge', 'Judges'),
        'public'       => true,
        'publicly_queryable' => false,
        'has_archive'  => false,
        'menu_icon'    => 'dashicons-groups',
        'menu_position' => 22,
        'supports'     => ['title', 'editor', 'thumbnail', 'revisions'],
        'show_in_rest' => true,
    ]);

    register_post_type('partner', [
        'label'        => 'Partners',
        'labels'       => davidson_labels('Partner', 'Partners'),
        'public'       => true,
        'publicly_queryable' => false,
        'has_archive'  => false,
        'menu_icon'    => 'dashicons-building',
        'menu_position' => 23,
        'supports'     => ['title', 'editor', 'thumbnail'],
        'show_in_rest' => true,
    ]);
}
add_action('init', 'davidson_register_post_types');

/**
 * Put the year into a project's permalink.
 */
function davidson_project_permalink(string $link, WP_Post $post): string
{
    if ($post->post_type !== 'project') {
        return $link;
    }
    $year = get_post_meta($post->ID, 'project_year', true);
    return str_replace('%prize_year%', $year !== '' ? (string) $year : 'archive', $link);
}
add_filter('post_type_link', 'davidson_project_permalink', 10, 2);

/**
 * Teach WordPress to resolve /awards/<year>/<slug>, which the rewrite slug
 * alone does not do once %prize_year% has been substituted.
 */
function davidson_project_rewrites(): void
{
    add_rewrite_rule(
        '^awards/([0-9]{4})/([^/]+)/?$',
        'index.php?post_type=project&name=$matches[2]',
        'top'
    );
    add_rewrite_rule(
        '^awards/([0-9]{4})/?$',
        'index.php?post_type=prize_year&name=$matches[1]',
        'top'
    );
}
add_action('init', 'davidson_project_rewrites');

function davidson_labels(string $single, string $plural): array
{
    return [
        'name'          => $plural,
        'singular_name' => $single,
        'add_new_item'  => "Add {$single}",
        'edit_item'     => "Edit {$single}",
        'new_item'      => "New {$single}",
        'view_item'     => "View {$single}",
        'search_items'  => "Search {$plural}",
        'not_found'     => "No {$plural} yet",
        'all_items'     => "All {$plural}",
        'menu_name'     => $plural,
    ];
}
