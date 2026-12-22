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
    $link = add_query_arg(
        ['davidson_claim' => rawurlencode($token), 'team' => $team_id],
        davidson_board_url('teams')
    );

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
