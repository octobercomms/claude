<?php
/**
 * Meta fields.
 *
 * Registered with register_post_meta rather than an editor UI library, so the
 * data is in the REST API and in WP-CLI from the start and the import does not
 * depend on any plugin being active. The editing UI comes later; the model is
 * what the migration needs now.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

/**
 * field => type, per post type. Anything array-shaped is stored as JSON in a
 * single meta row, because the repeaters here (key dates, team credits) are
 * always read whole and never queried across posts.
 */
const DAVIDSON_META = [
    'prize_year' => [
        'year'              => 'integer',
        'theme_title'       => 'string',
        'theme_statement'   => 'string',
        'status'            => 'string',   // announced|open|judging|shortlisted|complete
        'key_dates'         => 'json',     // [{label, date}]
        'prize_main'        => 'string',   // e.g. "£10,000"
        'prize_honorarium'  => 'string',
        'entry_url'         => 'string',
        'entries_open'      => 'boolean',
        'creative_partner'  => 'integer',  // partner post id
        'jury'              => 'json',     // [{judge_id, role, organisation, is_chair}]
        'expert_advisors'   => 'json',     // [{judge_id, role}]
    ],
    'project' => [
        'project_year'   => 'integer',
        'studio'         => 'string',
        'strapline'      => 'string',
        'team_credits'   => 'json',     // [{name, role, practice}]
        'film_url'       => 'string',
        'source_url'     => 'string',   // where it was migrated from
    ],
    'judge' => [
        'organisation' => 'string',
        'website'      => 'string',
    ],
    'partner' => [
        'website' => 'string',
    ],
];

function davidson_register_meta(): void
{
    foreach (DAVIDSON_META as $post_type => $fields) {
        foreach ($fields as $key => $type) {
            register_post_meta($post_type, $key, [
                'type'          => $type === 'json' ? 'string' : $type,
                'single'        => true,
                'show_in_rest'  => true,
                'auth_callback' => static fn (): bool => current_user_can('edit_posts'),
            ]);
        }
    }
}
add_action('init', 'davidson_register_meta');

/**
 * Read a JSON meta field as an array. Returns [] rather than null or false, so
 * callers can foreach over it without checking first.
 */
function davidson_meta_list(int $post_id, string $key): array
{
    $raw = get_post_meta($post_id, $key, true);
    if (!is_string($raw) || $raw === '') {
        return [];
    }
    $value = json_decode($raw, true);
    return is_array($value) ? $value : [];
}

function davidson_set_meta_list(int $post_id, string $key, array $value): void
{
    update_post_meta($post_id, $key, wp_json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
}
