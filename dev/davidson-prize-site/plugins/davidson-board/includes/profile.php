<?php
/**
 * A collaborator's card, stored on their WordPress account.
 *
 * The Cloudflare board keeps a people table. Here a person is a wp_user and
 * the card is their user meta, which is what makes the rebuild worth doing:
 * the account, the unique email, the password-free session, the roles and the
 * GDPR export and erase hooks all come from WordPress rather than being
 * written again.
 *
 * The one column that does not survive the move is email_key. It existed so
 * two people could not claim one address; wp_users enforces that itself.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

const DAVIDSON_CARD_META = [
    'discipline_group',
    'role',
    'region',
    'hours',
    'bio',
    'tags',
    'links',
    'published',
    'moderation',
    'status',
    'team_id',
    'cycle',
    'confirmed_at',
    'dormant_cycles',
    'consent_marketing',
    'consent_source',
    'updated_at',
];

/** Meta keys are prefixed so nothing else in the install can collide. */
function davidson_meta_key(string $field): string
{
    return 'davidson_' . $field;
}

/** Fields held as JSON in one row rather than as many rows. */
function davidson_is_list_field(string $field): bool
{
    return in_array($field, ['tags', 'links'], true);
}

/**
 * Read a card.
 *
 * Returns null where there is no such user, so a caller never has to tell an
 * empty card from a missing one.
 */
function davidson_get_card(int $user_id): ?array
{
    $user = get_userdata($user_id);
    if (!$user) {
        return null;
    }

    $card = [
        'id'    => $user_id,
        'name'  => $user->display_name,
        'email' => $user->user_email,
        // user_registered is the account's own record of when it began, so
        // created_at is not stored a second time.
        'created_at' => $user->user_registered,
    ];

    foreach (DAVIDSON_CARD_META as $field) {
        $raw = get_user_meta($user_id, davidson_meta_key($field), true);
        if (davidson_is_list_field($field)) {
            $decoded = is_string($raw) && $raw !== '' ? json_decode($raw, true) : [];
            $card[$field] = is_array($decoded) ? $decoded : [];
        } else {
            $card[$field] = is_string($raw) ? $raw : (string) $raw;
        }
    }

    // The defaults the schema gives these columns.
    $card['published'] = $card['published'] === '' ? 1 : (int) $card['published'];
    $card['moderation'] = $card['moderation'] ?: 'ok';
    $card['status'] = $card['status'] ?: 'available';
    $card['cycle'] = (int) $card['cycle'];
    $card['dormant_cycles'] = (int) $card['dormant_cycles'];
    $card['consent_marketing'] = (int) $card['consent_marketing'];

    return $card;
}

/**
 * Write the fields given and leave the rest alone.
 *
 * Takes values that davidson_card_fields has already cleaned. Anything not in
 * that list is ignored rather than trusted, so a caller cannot set moderation
 * or status by posting them alongside a bio.
 */
function davidson_save_card(int $user_id, array $fields): bool
{
    if (!get_userdata($user_id)) {
        return false;
    }

    if (array_key_exists('name', $fields)) {
        wp_update_user(['ID' => $user_id, 'display_name' => $fields['name']]);
    }

    foreach ($fields as $field => $value) {
        if ($field === 'name' || !in_array($field, DAVIDSON_CARD_META, true)) {
            continue;
        }
        if (davidson_is_list_field($field)) {
            update_user_meta($user_id, davidson_meta_key($field), wp_json_encode(array_values((array) $value)));
        } else {
            update_user_meta($user_id, davidson_meta_key($field), (string) $value);
        }
    }

    update_user_meta($user_id, davidson_meta_key('updated_at'), gmdate('c'));
    return true;
}

/**
 * Whether a card is shown on the board.
 *
 * Three separate things have to be true, and they are separate on purpose:
 * the member can hold their own card back (published), a moderator can hold
 * or block it (moderation), and only this cycle's cards are shown (cycle).
 */
function davidson_card_is_visible(array $card): bool
{
    return $card['published'] === 1
        && $card['moderation'] === 'ok'
        && $card['cycle'] === davidson_current_cycle();
}

/** The cycle now open. One per prize year. */
function davidson_current_cycle(): int
{
    return (int) get_option('davidson_board_cycle', (int) gmdate('Y'));
}

/**
 * The cards for the board, already filtered.
 *
 * Filtering in the query rather than in PHP: the board is meant to grow to a
 * few hundred cards and the alternative loads every user to discard most.
 */
function davidson_find_cards(array $args = []): array
{
    // A card that has never been held has no row for published or for
    // moderation, so each test needs its NOT EXISTS arm. Without it a card was
    // created, saved, and then absent from the board: the read side defaults
    // both to shown and ok, and the query has to agree with the read side or
    // the two disagree about what exists.
    $meta = [
        'relation' => 'AND',
        [
            'relation' => 'OR',
            ['key' => davidson_meta_key('moderation'), 'value' => 'ok'],
            ['key' => davidson_meta_key('moderation'), 'compare' => 'NOT EXISTS'],
        ],
        [
            'relation' => 'OR',
            ['key' => davidson_meta_key('published'), 'value' => '1'],
            ['key' => davidson_meta_key('published'), 'compare' => 'NOT EXISTS'],
        ],
        // The cycle has no default: a card belongs to the year it was made
        // for, and one with no cycle is not on any board.
        ['key' => davidson_meta_key('cycle'), 'value' => (string) davidson_current_cycle()],
    ];

    if (!empty($args['group']) && davidson_is_group($args['group'])) {
        $meta[] = ['key' => davidson_meta_key('discipline_group'), 'value' => $args['group']];
    }
    if (!empty($args['status'])) {
        $meta[] = ['key' => davidson_meta_key('status'), 'value' => $args['status']];
    }

    $query = [
        'role'       => 'collaborator',
        'meta_query' => $meta,
        'number'     => (int) ($args['number'] ?? 60),
        'offset'     => (int) ($args['offset'] ?? 0),
        'orderby'    => 'display_name',
        'order'      => 'ASC',
        'fields'     => 'ID',
    ];

    if (!empty($args['search'])) {
        // Searching meta needs the meta query, not the users search, which
        // only reaches the account's own columns.
        $query['meta_query'][] = [
            'relation' => 'OR',
            ['key' => davidson_meta_key('role'), 'value' => $args['search'], 'compare' => 'LIKE'],
            ['key' => davidson_meta_key('bio'), 'value' => $args['search'], 'compare' => 'LIKE'],
            ['key' => davidson_meta_key('tags'), 'value' => $args['search'], 'compare' => 'LIKE'],
            ['key' => davidson_meta_key('region'), 'value' => $args['search'], 'compare' => 'LIKE'],
        ];
    }

    $found = get_users($query);
    $cards = [];
    foreach ($found as $id) {
        $card = davidson_get_card((int) $id);
        if ($card) {
            $cards[] = $card;
        }
    }
    return $cards;
}

/**
 * The card as the public board sees it.
 *
 * The email never leaves the server. An introduction is relayed by the site,
 * so one member never learns another's address, and scraping the board gives
 * a list of names rather than a mailing list.
 */
function davidson_public_card(array $card): array
{
    return [
        'id'               => $card['id'],
        'name'             => $card['name'],
        'discipline_group' => $card['discipline_group'],
        'role'             => $card['role'],
        'region'           => $card['region'],
        'hours'            => $card['hours'],
        'bio'              => $card['bio'],
        'tags'             => $card['tags'],
        'links'            => $card['links'],
        'status'           => $card['status'],
    ];
}
