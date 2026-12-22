<?php
/**
 * Taxonomies.
 *
 * Award status is a taxonomy rather than a meta field because the archive the
 * team asked for needs to filter on it, and a taxonomy gives that for free
 * along with a term archive per status.
 *
 * The terms are the headings the live year pages already use, so nobody has to
 * learn new vocabulary: WINNER, PEOPLE'S CHOICE PRIZE, CHAIR'S HIGHLY
 * COMMENDED, THE FINALISTS, THE LONGLIST.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

const DAVIDSON_AWARDS = [
    'winner'           => 'Winner',
    'peoples-choice'   => "People's Choice Prize",
    'highly-commended' => "Chair's Highly Commended",
    'finalist'         => 'Finalist',
    'longlist'         => 'Longlist',
];

function davidson_register_taxonomies(): void
{
    register_taxonomy('award', ['project'], [
        'label'             => 'Award',
        'hierarchical'      => true,
        'public'            => true,
        'show_admin_column' => true,
        'show_in_rest'      => true,
        'rewrite'           => ['slug' => 'award', 'with_front' => false],
    ]);

    // Discipline is for the collaborators board and for filtering projects by
    // the kind of practice behind them.
    register_taxonomy('discipline', ['project'], [
        'label'             => 'Discipline',
        'hierarchical'      => false,
        'public'            => true,
        'show_admin_column' => true,
        'show_in_rest'      => true,
        'rewrite'           => ['slug' => 'discipline', 'with_front' => false],
    ]);
}
add_action('init', 'davidson_register_taxonomies');

/**
 * Create the award terms once, on activation, so the import has something to
 * attach to and the admin dropdown is not empty on a fresh install.
 */
function davidson_seed_award_terms(): void
{
    foreach (DAVIDSON_AWARDS as $slug => $name) {
        if (!term_exists($slug, 'award')) {
            wp_insert_term($name, 'award', ['slug' => $slug]);
        }
    }
}
