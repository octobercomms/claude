<?php
/**
 * Data protection.
 *
 * The Foundation is the controller and has to be able to answer a subject
 * access request and an erasure request. The Cloudflare board has its own
 * endpoints for both. WordPress has the machinery already, under Tools >
 * Privacy: a request is verified by email, and every registered exporter and
 * eraser is run. Registering here means the board answers those requests
 * through the same route as the rest of the site, with the same audit trail,
 * and that nobody has to remember the board is separate.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

/** Everything the board holds about a person, in the order it was asked for. */
function davidson_privacy_exporter(string $email, int $page = 1): array
{
    $user = get_user_by('email', $email);
    if (!$user || !davidson_is_collaborator((int) $user->ID)) {
        return ['data' => [], 'done' => true];
    }

    $card = davidson_get_card((int) $user->ID);
    if (!$card) {
        return ['data' => [], 'done' => true];
    }

    $labels = [
        'name'              => 'Name',
        'email'             => 'Email address',
        'discipline_group'  => 'Discipline',
        'role'              => 'Role',
        'region'            => 'Where you are based',
        'hours'             => 'Hours a week',
        'bio'               => 'About you',
        'status'            => 'Status',
        'published'         => 'Shown on the board',
        'consent_marketing' => 'Agreed to hear about the Prize',
        'consent_source'    => 'What you were shown when you agreed',
        'cycle'             => 'Prize year',
        'confirmed_at'      => 'Last confirmed',
        'created_at'        => 'Joined',
        'updated_at'        => 'Last changed',
    ];

    $items = [];
    foreach ($labels as $field => $label) {
        if (($card[$field] ?? '') === '' && $card[$field] !== 0) {
            continue;
        }
        $items[] = ['name' => $label, 'value' => (string) $card[$field]];
    }

    foreach ($card['tags'] as $tag) {
        $items[] = ['name' => 'Tag', 'value' => (string) $tag];
    }
    foreach ($card['links'] as $link) {
        $items[] = ['name' => 'Work sample', 'value' => sprintf('%s: %s', $link['label'] ?? '', $link['url'] ?? '')];
    }

    $export = [[
        'group_id'    => 'davidson-board',
        'group_label' => 'Collaborators board',
        'item_id'     => 'davidson-card-' . $user->ID,
        'data'        => $items,
    ]];

    // The log is the record of what was done to the card and when, which is
    // part of what a subject access request asks for.
    $events = [];
    foreach (davidson_log_for((int) $user->ID) as $row) {
        $events[] = ['name' => (string) $row['created_at'], 'value' => (string) $row['event']];
    }
    if ($events) {
        $export[] = [
            'group_id'    => 'davidson-board-log',
            'group_label' => 'Collaborators board activity',
            'item_id'     => 'davidson-log-' . $user->ID,
            'data'        => $events,
        ];
    }

    return ['data' => $export, 'done' => true];
}

/**
 * Erase what the board holds.
 *
 * The card goes. The log keeps the fact that events happened, with the
 * person's id removed, because the Foundation has to be able to show that it
 * acted on a request without keeping the person it acted for. Nothing in a
 * log row identifies anybody once subject_id is null.
 */
function davidson_privacy_eraser(string $email, int $page = 1): array
{
    $user = get_user_by('email', $email);
    if (!$user || !davidson_is_collaborator((int) $user->ID)) {
        return ['items_removed' => false, 'items_retained' => false, 'messages' => [], 'done' => true];
    }

    $user_id = (int) $user->ID;

    // wp_delete_user lives in wp-admin and is not loaded on the front end or
    // in CLI. The privacy tool runs in admin, so this was invisible there and
    // fatal anywhere else, including a "delete my account" button on a page.
    if (!function_exists('wp_delete_user')) {
        require_once ABSPATH . 'wp-admin/includes/user.php';
    }

    foreach (DAVIDSON_CARD_META as $field) {
        delete_user_meta($user_id, davidson_meta_key($field));
    }

    global $wpdb;
    $wpdb->update(davidson_log_table(), ['subject_id' => null], ['subject_id' => $user_id], ['%d'], ['%d']);

    // Membership of a team is another person's record too: the team stays and
    // the name on it goes, so a lead is not left with a team that silently
    // lost a member it is still counting.
    davidson_forget_team_memberships($user_id);

    wp_delete_user($user_id);
    davidson_log('erased');

    return [
        'items_removed'  => true,
        'items_retained' => true,
        'messages'       => [
            'The card and the account are deleted. The board keeps a dated record that each '
            . 'action happened, with nothing in it that identifies the person, because the '
            . 'Foundation has to be able to show it acted on the request.',
        ],
        'done' => true,
    ];
}

add_filter('wp_privacy_personal_data_exporters', static function (array $exporters): array {
    $exporters['davidson-board'] = [
        'exporter_friendly_name' => 'Collaborators board',
        'callback'               => 'davidson_privacy_exporter',
    ];
    return $exporters;
});

add_filter('wp_privacy_personal_data_erasers', static function (array $erasers): array {
    $erasers['davidson-board'] = [
        'eraser_friendly_name' => 'Collaborators board',
        'callback'             => 'davidson_privacy_eraser',
    ];
    return $erasers;
});
