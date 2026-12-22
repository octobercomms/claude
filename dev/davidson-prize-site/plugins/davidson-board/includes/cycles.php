<?php
/**
 * Prize years, and what happens to a card between them.
 *
 * The privacy notice makes a specific promise:
 *
 *   Your entry: until you delete it. We will ask you once a cycle whether you
 *   still want to be listed. If you do not confirm for three cycles in a row,
 *   we delete it.
 *
 * Three obligations, and none of them existed. dormant_cycles and
 * confirmed_at were written and never read, nobody was ever asked, and
 * nothing was ever deleted.
 *
 * Opening a cycle is a deliberate act, not a date. The Foundation decides
 * when a prize year begins, and a scheduled job that quietly deletes people's
 * records on a day nobody chose is the wrong default for something that
 * cannot be undone. So this runs when a moderator runs it, after showing them
 * exactly who it would delete, by name.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

/** Missed cycles before a card is deleted, as the notice says. */
const DAVIDSON_DORMANT_LIMIT = 3;

/**
 * How many cycles since this person last confirmed.
 *
 * Derived from the cycle on the card rather than read from dormant_cycles,
 * because confirming sets the cycle and that is also what the board query
 * tests. Two stored numbers that mean the same thing disagree eventually, and
 * the one that decides a deletion should be the one the rest of the board
 * already trusts. dormant_cycles is kept in step for the screens and the
 * export; nothing decides anything from it.
 */
function davidson_cycles_missed(array $card, ?int $open = null): int
{
    $open = $open ?? davidson_current_cycle();
    $cycle = (int) $card['cycle'];
    if ($cycle <= 0) {
        // No cycle at all: a card that never joined one is not on any board
        // and there is nothing to count from.
        return 0;
    }
    return max(0, $open - $cycle);
}

/** Every collaborator, whatever cycle they are on. */
function davidson_all_members(int $limit = 2000): array
{
    $found = get_users([
        'role'    => 'collaborator',
        'number'  => $limit,
        'orderby' => 'display_name',
        'order'   => 'ASC',
        'fields'  => 'ID',
    ]);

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
 * What opening $next would do, without doing any of it.
 *
 * Always run before the real thing. The delete list names living people and
 * the action cannot be undone, so somebody has to be able to read it first.
 */
function davidson_cycle_plan(int $next): array
{
    $plan = ['next' => $next, 'current' => [], 'carried' => [], 'deleting' => []];

    foreach (davidson_all_members() as $card) {
        $missed = davidson_cycles_missed($card, $next);

        if ((int) $card['cycle'] === $next) {
            // Already on the cycle being opened: nothing to do.
            $plan['current'][] = $card;
        } elseif ($missed >= DAVIDSON_DORMANT_LIMIT) {
            $plan['deleting'][] = $card + ['missed' => $missed];
        } else {
            $plan['carried'][] = $card + ['missed' => $missed];
        }
    }

    return $plan;
}

/**
 * Open a prize year.
 *
 * Deletes the cards that have missed three cycles, brings the count on the
 * rest up to date, clears out the closed cycle's unanswered invitations, and
 * then asks everyone still here whether they want to be listed again.
 *
 * The order matters. Asking happens last so that nobody is invited to confirm
 * a card that this same run has just deleted.
 */
function davidson_open_cycle(int $next, bool $ask = true): array
{
    $open = davidson_current_cycle();
    if ($next <= $open) {
        return ['ok' => false, 'why' => 'A prize year can only move forward.'];
    }

    $plan = davidson_cycle_plan($next);
    $closing = $open;

    $deleted = 0;
    foreach ($plan['deleting'] as $card) {
        if (davidson_erase_member((int) $card['id'], 'dormant_deleted')) {
            $deleted++;
        }
    }

    foreach ($plan['carried'] as $card) {
        update_user_meta(
            (int) $card['id'],
            davidson_meta_key('dormant_cycles'),
            (string) davidson_cycles_missed($card, $next)
        );
    }

    update_option('davidson_board_cycle', $next);
    davidson_log('cycle_opened', null, sprintf('%d to %d', $closing, $next));

    $invitations = davidson_clear_old_invitations($closing);

    $asked = $ask ? davidson_ask_to_confirm($next) : 0;

    return [
        'ok'          => true,
        'from'        => $closing,
        'to'          => $next,
        'deleted'     => $deleted,
        'carried'     => count($plan['carried']),
        'already'     => count($plan['current']),
        'invitations' => $invitations,
        'asked'       => $asked,
    ];
}

/**
 * Drop unanswered invitations from a cycle that has closed.
 *
 * The notice says an invitation is deleted at the end of the cycle. A pending
 * row holds somebody's name and address, given by a third party, for a team
 * that is no longer forming. Confirmed members stay: they said yes, and the
 * team is their record too.
 */
function davidson_clear_old_invitations(int $closed): int
{
    $ids = get_posts([
        'post_type'   => 'team',
        'post_status' => ['publish', 'draft'],
        'numberposts' => -1,
        'fields'      => 'ids',
        'meta_query'  => [['key' => 'davidson_cycle', 'value' => (string) $closed]],
    ]);

    $dropped = 0;
    foreach ($ids as $id) {
        $members = davidson_team_members((int) $id);
        $keep = [];
        foreach ($members as $member) {
            if (($member['state'] ?? '') === 'pending') {
                $dropped++;
                continue;
            }
            $keep[] = $member;
        }
        if (count($keep) !== count($members)) {
            davidson_set_team_members((int) $id, $keep);
            davidson_log('invitations_cleared', null, 'team ' . $id);
        }
    }

    return $dropped;
}

/**
 * Ask everyone whether they still want to be listed.
 *
 * No sign-in link in it. Minting a live token for every member at once, in a
 * mail nobody asked for, is a lot of working keys in a lot of inboxes for one
 * administrative round. The mail points at the sign-in page, where they ask
 * for their own.
 */
function davidson_ask_to_confirm(int $cycle): int
{
    $sent = 0;

    foreach (davidson_all_members() as $card) {
        if ((int) $card['cycle'] === $cycle) {
            continue;
        }

        $missed = davidson_cycles_missed($card, $cycle);
        $left = DAVIDSON_DORMANT_LIMIT - $missed;

        $warning = $left <= 1
            ? "\n\nThis is the last year we will ask. If we do not hear from you, "
              . "your entry will be deleted when the next one opens.\n"
            : "\n";

        $ok = davidson_mail(
            $card['email'],
            sprintf('Do you still want to be on the collaborators board? (%d)', $cycle),
            sprintf(
                "The %d Davidson Prize is open and we are asking everyone on the "
                . "collaborators board whether they still want to be listed.\n\n"
                . "To stay on it, sign in and save your card:\n%s\n\n"
                . "Your entry is not shown until you do. Nothing is deleted, and you "
                . "can come back to it at any time.%s\n"
                . "If you would rather not be listed at all, you can delete your entry "
                . "from the same page.\n",
                $cycle,
                davidson_board_url('signin'),
                $warning
            )
        );

        if ($ok) {
            $sent++;
            davidson_log('asked_to_confirm', (int) $card['id'], (string) $cycle);
        }
    }

    return $sent;
}
