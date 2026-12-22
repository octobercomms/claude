<?php
/**
 * Teams.
 *
 * A team is a post, because it has an author (the lead), a title, a status and
 * a life of its own, and because that gives revisions and the admin's own
 * list screen free. Its members are a list on the post rather than posts of
 * their own: a membership has no life apart from its team, and a team has at
 * most twelve.
 *
 * A member row holds a name and, once they accept, a user id. It holds the
 * name separately because a lead invites people who have not joined the board
 * yet, and the team has to be able to show who it is waiting for.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

const DAVIDSON_TEAM_STATES = ['pending', 'confirmed', 'removed'];

/**
 * How long an invitation link works.
 *
 * The privacy notice tells people the link stops working after 60 days.
 * invited_at was stored and never read, so it did not: a token minted for a
 * team that never formed stayed live indefinitely.
 */
const DAVIDSON_INVITE_DAYS = 60;

/** Whether an invitation is still within its 60 days. */
function davidson_invite_is_live(array $member): bool
{
    $invited = (string) ($member['invited_at'] ?? '');
    if ($invited === '') {
        // Invited before this was recorded: treat as live rather than
        // silently voiding somebody's pending invitation on upgrade.
        return true;
    }
    $at = strtotime($invited);
    return $at !== false && $at > time() - (DAVIDSON_INVITE_DAYS * DAY_IN_SECONDS);
}

function davidson_register_team_type(): void
{
    register_post_type('team', [
        'labels' => [
            'name'          => 'Teams',
            'singular_name' => 'Team',
        ],
        'public'              => false,
        'show_ui'             => true,
        'show_in_menu'        => 'davidson-board',
        'supports'            => ['title', 'author'],
        'capability_type'     => 'post',
        'map_meta_cap'        => true,
        'exclude_from_search' => true,
    ]);
}

/** A team's members, as stored. */
function davidson_team_members(int $team_id): array
{
    $raw = get_post_meta($team_id, 'davidson_members', true);
    $members = is_string($raw) && $raw !== '' ? json_decode($raw, true) : [];
    return is_array($members) ? $members : [];
}

function davidson_set_team_members(int $team_id, array $members): void
{
    $members = array_slice(array_values($members), 0, DAVIDSON_LIMITS['members']);
    update_post_meta($team_id, 'davidson_members', wp_json_encode($members));
}

/**
 * Add someone to a team, by address.
 *
 * The address is stored only until they accept. A member who has not accepted
 * is someone else's assertion that they are involved, so until they confirm,
 * the board holds the invitation and does not show their name publicly.
 */
function davidson_invite_member(int $team_id, string $name, string $email, string $role = '', string $group = ''): bool
{
    $email = davidson_email_key($email);
    $name = davidson_clean($name, DAVIDSON_LIMITS['name']);
    if ($email === '' || $name === '') {
        return false;
    }

    $members = davidson_team_members($team_id);
    if (count($members) >= DAVIDSON_LIMITS['members']) {
        return false;
    }
    foreach ($members as $member) {
        if (($member['email'] ?? '') === $email && ($member['state'] ?? '') !== 'removed') {
            return false;
        }
    }

    $token = wp_generate_password(32, false);
    $members[] = [
        'name'       => $name,
        'email'      => $email,
        'role'       => davidson_clean($role, DAVIDSON_LIMITS['role']),
        'group'      => davidson_is_group($group) ? $group : '',
        'state'      => 'pending',
        'user_id'    => 0,
        'token'      => hash('sha256', $token),
        'invited_at' => gmdate('c'),
    ];
    davidson_set_team_members($team_id, $members);
    davidson_log('invited', null, 'team ' . $team_id);

    $team = get_post($team_id);
    // The token alone, because it is what the invitation is looked up by. The
    // team id would add nothing to the link and would name the team to
    // anything that sees the URL before the person opens it.
    $link = add_query_arg('davidson_claim', rawurlencode($token), davidson_board_url('teams'));

    return davidson_mail(
        $email,
        'You have been named in a team',
        sprintf(
            "Hello %s,\n\n"
            . "%s has named you as part of their team \"%s\" for The Davidson Prize.\n\n"
            . "Nothing is shown publicly until you confirm. To confirm, or to say you are "
            . "not involved and have your name removed:\n\n%s\n\n"
            . "If you do nothing, your name stays off the board.\n",
            $name,
            get_the_author_meta('display_name', (int) $team->post_author),
            get_the_title($team_id),
            $link
        )
    );
}

/**
 * Accept or decline an invitation.
 *
 * $accept false removes the row outright rather than marking it declined: a
 * person who says they are not involved should not leave a trace on someone
 * else's team saying that they were asked.
 */
function davidson_claim_membership(int $team_id, string $token, bool $accept, int $user_id = 0): bool
{
    $hash = hash('sha256', davidson_clean($token, 128));
    $members = davidson_team_members($team_id);
    $changed = false;

    foreach ($members as $i => $member) {
        if (!hash_equals((string) ($member['token'] ?? ''), $hash)) {
            continue;
        }
        // Checked here too, not only where the invitation is looked up: this
        // is the function that writes, and a caller that found the row some
        // other way must not be able to spend an expired token.
        if (!davidson_invite_is_live($member)) {
            return false;
        }
        if ($accept) {
            $members[$i]['state'] = 'confirmed';
            $members[$i]['user_id'] = $user_id;
            $members[$i]['confirmed_at'] = gmdate('c');
            // The token is spent and the address is no longer needed: the
            // account holds it now.
            unset($members[$i]['token'], $members[$i]['email']);
        } else {
            unset($members[$i]);
        }
        $changed = true;
        break;
    }

    if (!$changed) {
        return false;
    }

    davidson_set_team_members($team_id, $members);
    davidson_log($accept ? 'membership_confirmed' : 'membership_declined', $user_id ?: null, 'team ' . $team_id);
    return true;
}

/**
 * Take a person off every team they are on.
 *
 * Called when an account is erased. The row goes rather than being blanked,
 * so a lead sees a team that is a member short rather than one listing a
 * person who no longer exists.
 */
function davidson_forget_team_memberships(int $user_id): void
{
    $teams = get_posts([
        'post_type'   => 'team',
        'post_status' => 'any',
        'numberposts' => -1,
        'fields'      => 'ids',
    ]);

    foreach ($teams as $team_id) {
        $members = davidson_team_members((int) $team_id);
        $kept = array_filter($members, static fn (array $m): bool => (int) ($m['user_id'] ?? 0) !== $user_id);
        if (count($kept) !== count($members)) {
            davidson_set_team_members((int) $team_id, $kept);
        }
    }

    // A team whose lead has gone is unpublished and detached from them.
    //
    // Detaching is what keeps it: wp_delete_user deletes the user's posts
    // outright unless they have been reassigned, so setting the status alone
    // left the team unpublished for a moment and then gone. Its other members
    // confirmed their own involvement and that record is theirs, not the
    // lead's, so it should not be destroyed because someone else left.
    //
    // The team's name and angle describe a proposal rather than a person, and
    // post_author was the only part of it that pointed at the lead. With that
    // at 0 the team identifies nobody who has asked to be forgotten, and the
    // Foundation can decide what becomes of it.
    $led = get_posts([
        'post_type'   => 'team',
        'post_status' => 'any',
        'numberposts' => -1,
        'author'      => $user_id,
        'fields'      => 'ids',
    ]);
    foreach ($led as $team_id) {
        wp_update_post([
            'ID'          => (int) $team_id,
            'post_status' => 'draft',
            'post_author' => 0,
        ]);
        davidson_log('team_orphaned', null, 'team ' . $team_id);
    }
}

/** The members a team may show: the ones who said yes. */
function davidson_public_members(int $team_id): array
{
    $out = [];
    foreach (davidson_team_members($team_id) as $member) {
        if (($member['state'] ?? '') !== 'confirmed') {
            continue;
        }
        $out[] = [
            'name'  => (string) ($member['name'] ?? ''),
            'role'  => (string) ($member['role'] ?? ''),
            'group' => (string) ($member['group'] ?? ''),
            'id'    => (int) ($member['user_id'] ?? 0),
        ];
    }
    return $out;
}

/* ------------------------------------------------- reading and writing -- */

const DAVIDSON_TEAM_META = ['angle', 'arch_name', 'arch_reg', 'status', 'join_by', 'open_roles', 'cycle'];

/** Read a team. Null where there is none. */
function davidson_get_team(int $team_id): ?array
{
    $post = get_post($team_id);
    if (!$post || $post->post_type !== 'team') {
        return null;
    }

    $team = [
        'id'        => $team_id,
        'name'      => $post->post_title,
        'lead_id'   => (int) $post->post_author,
        'lead_name' => (string) get_the_author_meta('display_name', (int) $post->post_author),
        'published' => $post->post_status === 'publish',
    ];

    foreach (DAVIDSON_TEAM_META as $field) {
        $raw = get_post_meta($team_id, 'davidson_' . $field, true);
        if ($field === 'open_roles') {
            $decoded = is_string($raw) && $raw !== '' ? json_decode($raw, true) : [];
            $team[$field] = is_array($decoded) ? $decoded : [];
        } else {
            $team[$field] = is_string($raw) ? $raw : (string) $raw;
        }
    }

    $team['status'] = $team['status'] ?: 'forming';
    $team['cycle'] = (int) $team['cycle'];
    $team['members'] = davidson_public_members($team_id);

    return $team;
}

/** Write the fields given, leaving the rest. Takes cleaned values. */
function davidson_save_team(int $team_id, array $fields): bool
{
    if (!get_post($team_id)) {
        return false;
    }

    if (array_key_exists('name', $fields)) {
        wp_update_post(['ID' => $team_id, 'post_title' => $fields['name']]);
    }

    foreach ($fields as $field => $value) {
        if (!in_array($field, DAVIDSON_TEAM_META, true)) {
            continue;
        }
        if ($field === 'open_roles') {
            update_post_meta($team_id, 'davidson_open_roles', wp_json_encode(array_values((array) $value)));
        } else {
            update_post_meta($team_id, 'davidson_' . $field, (string) $value);
        }
    }

    return true;
}

/** How many teams this person leads in the cycle now open. */
function davidson_teams_led(int $user_id): int
{
    return count(get_posts([
        'post_type'   => 'team',
        'post_status' => ['publish', 'draft'],
        'author'      => $user_id,
        'numberposts' => -1,
        'fields'      => 'ids',
        'meta_query'  => [['key' => 'davidson_cycle', 'value' => (string) davidson_current_cycle()]],
    ]));
}

/** Whether this person may edit this team. */
function davidson_can_edit_team(int $team_id, ?int $user_id = null): bool
{
    $user_id = $user_id ?: get_current_user_id();
    if ($user_id === 0) {
        return false;
    }
    if (davidson_can_moderate($user_id)) {
        return true;
    }
    $post = get_post($team_id);
    return $post && (int) $post->post_author === $user_id;
}

/** The teams on show, newest first. */
function davidson_find_teams(array $args = []): array
{
    $meta = [['key' => 'davidson_cycle', 'value' => (string) davidson_current_cycle()]];

    if (!empty($args['status'])) {
        $meta[] = ['key' => 'davidson_status', 'value' => $args['status']];
    }

    $ids = get_posts([
        'post_type'   => 'team',
        'post_status' => 'publish',
        'numberposts' => (int) ($args['number'] ?? 40),
        'offset'      => (int) ($args['offset'] ?? 0),
        'orderby'     => 'date',
        'order'       => 'DESC',
        'fields'      => 'ids',
        'meta_query'  => $meta,
    ]);

    $teams = [];
    foreach ($ids as $id) {
        $team = davidson_get_team((int) $id);
        if (!$team) {
            continue;
        }
        // Filtering on an open role is done here rather than in the query:
        // the roles are a JSON blob in one row, so a LIKE against it would
        // match a label as readily as a discipline.
        if (!empty($args['needs'])) {
            $groups = array_column($team['open_roles'], 'group');
            if (!in_array($args['needs'], $groups, true)) {
                continue;
            }
        }
        $teams[] = $team;
    }
    return $teams;
}

/** The team a person is on, if any, for the cycle now open. */
function davidson_team_of(int $user_id): ?array
{
    $ids = get_posts([
        'post_type'   => 'team',
        'post_status' => ['publish', 'draft'],
        'numberposts' => -1,
        'fields'      => 'ids',
        'meta_query'  => [['key' => 'davidson_cycle', 'value' => (string) davidson_current_cycle()]],
    ]);

    foreach ($ids as $id) {
        $post = get_post((int) $id);
        if ($post && (int) $post->post_author === $user_id) {
            return davidson_get_team((int) $id);
        }
        foreach (davidson_team_members((int) $id) as $member) {
            if ((int) ($member['user_id'] ?? 0) === $user_id && ($member['state'] ?? '') === 'confirmed') {
                return davidson_get_team((int) $id);
            }
        }
    }
    return null;
}

/**
 * The invitation a token names, if it is still good.
 *
 * Returns the team id and the member's row, or null. Used by the claim page
 * to show who is being asked and by which team before anyone clicks a button.
 */
function davidson_find_invitation(string $token): ?array
{
    $hash = hash('sha256', davidson_clean($token, 128));
    if ($hash === hash('sha256', '')) {
        return null;
    }

    $ids = get_posts([
        'post_type'   => 'team',
        'post_status' => ['publish', 'draft'],
        'numberposts' => -1,
        'fields'      => 'ids',
    ]);

    foreach ($ids as $id) {
        foreach (davidson_team_members((int) $id) as $member) {
            if (($member['state'] ?? '') !== 'pending') {
                continue;
            }
            // An expired invitation is simply not found, which is the same
            // answer a wrong token gets. The claim page already says the link
            // is no longer good, and saying more would tell whoever holds an
            // old link that it was once real and which team it was for.
            if (!davidson_invite_is_live($member)) {
                continue;
            }
            if (hash_equals((string) ($member['token'] ?? ''), $hash)) {
                return ['team_id' => (int) $id, 'member' => $member];
            }
        }
    }
    return null;
}
