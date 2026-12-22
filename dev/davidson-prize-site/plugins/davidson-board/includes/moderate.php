<?php
/**
 * Moderation.
 *
 * Caro administers the board on the Foundation's behalf, so the people doing
 * this are not developers and will not read a database. Everything a decision
 * needs has to be on one screen: the card as the board shows it, what was
 * said about it, what has happened to this person before, and the two
 * buttons.
 *
 * Until now the moderation field could be read and never written. A card
 * could be reported, and nothing in the product could take it down.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

const DAVIDSON_MENU = 'davidson-board';

/** A card is on the board, or held off it. */
const DAVIDSON_MODERATION_STATES = ['ok', 'held'];

/**
 * Take a card off the board.
 *
 * The card is not deleted and the member keeps their account, because most
 * holds end in the card going back up. What changes is one meta value, which
 * davidson_card_is_visible already tests.
 */
function davidson_hold_card(int $user_id, string $note = ''): bool
{
    $card = davidson_get_card($user_id);
    if (!$card) {
        return false;
    }

    update_user_meta($user_id, davidson_meta_key('moderation'), 'held');
    davidson_log('held', $user_id, $note);

    davidson_mail(
        $card['email'],
        'Your collaborators board card',
        "Your card has been taken off the collaborators board while we look at it.\n\n"
        . "Your account is unchanged and nothing has been deleted. You can still sign in "
        . "and see your card at " . davidson_board_url('card') . "\n\n"
        . "If you think this is a mistake, reply to this email.\n"
    );

    return true;
}

/** Put a card back on the board. */
function davidson_release_card(int $user_id): bool
{
    $card = davidson_get_card($user_id);
    if (!$card) {
        return false;
    }

    update_user_meta($user_id, davidson_meta_key('moderation'), 'ok');
    davidson_log('released', $user_id);

    davidson_mail(
        $card['email'],
        'Your collaborators board card',
        "Your card is back on the collaborators board.\n\n"
        . "You can see it at " . davidson_board_url() . "\n"
    );

    return true;
}

/**
 * Every held card.
 *
 * Its own query because davidson_find_cards is the public board's, which
 * excludes exactly these. The two want opposite things and sharing one
 * function would mean a flag that inverts it.
 */
function davidson_held_cards(int $limit = 100): array
{
    $found = get_users([
        'role'       => 'collaborator',
        'meta_key'   => davidson_meta_key('moderation'),
        'meta_value' => 'held',
        'number'     => $limit,
        'orderby'    => 'display_name',
        'order'      => 'ASC',
        'fields'     => 'ID',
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

/** The whole log, newest first, for the activity screen. */
function davidson_recent_events(int $limit = 200): array
{
    global $wpdb;
    $table = davidson_log_table();
    return (array) $wpdb->get_results(
        $wpdb->prepare(
            "SELECT id, event, subject_id, actor_id, detail, created_at
             FROM $table ORDER BY id DESC LIMIT %d",
            $limit
        ),
        ARRAY_A
    );
}

/* -------------------------------------------------------------------------
 * The menu
 * ---------------------------------------------------------------------- */

add_action('admin_menu', static function (): void {
    if (!davidson_can_moderate()) {
        return;
    }

    $open = davidson_open_report_count();

    // The count in the menu, the way comments do it. Someone who opens the
    // admin for another reason should not have to go looking to find that
    // three cards are waiting.
    $title = 'Collaborators Board';
    if ($open > 0) {
        $title .= sprintf(
            ' <span class="awaiting-mod"><span class="pending-count">%d</span></span>',
            $open
        );
    }

    add_menu_page(
        'Collaborators Board',
        $title,
        'davidson_moderate_board',
        DAVIDSON_MENU,
        'davidson_reports_screen',
        'dashicons-groups',
        26
    );

    add_submenu_page(
        DAVIDSON_MENU,
        'Reports',
        'Reports',
        'davidson_moderate_board',
        DAVIDSON_MENU,
        'davidson_reports_screen'
    );

    add_submenu_page(
        DAVIDSON_MENU,
        'Held cards',
        'Held cards',
        'davidson_moderate_board',
        'davidson-held',
        'davidson_held_screen'
    );

    add_submenu_page(
        DAVIDSON_MENU,
        'Prize year',
        'Prize year',
        'davidson_moderate_board',
        'davidson-cycle',
        'davidson_cycle_screen'
    );

    add_submenu_page(
        DAVIDSON_MENU,
        'Activity',
        'Activity',
        'davidson_moderate_board',
        'davidson-activity',
        'davidson_activity_screen'
    );
}, 9);

/* -------------------------------------------------------------------------
 * Acting on a card
 * ---------------------------------------------------------------------- */

/**
 * Hold, release and dismiss, from the admin screens.
 *
 * admin_post rather than handling the POST inside the screen callback: a
 * screen that acts on its own GET would be followed by anything that
 * prefetches links, and a POST that redirects means a reload does not repeat
 * the decision.
 */
function davidson_handle_moderation(): void
{
    if (!davidson_can_moderate()) {
        wp_die('You cannot moderate the board.', '', ['response' => 403]);
    }

    $action = isset($_POST['davidson_mod']) ? sanitize_key((string) $_POST['davidson_mod']) : '';
    $about = isset($_POST['about']) ? (int) $_POST['about'] : 0;

    check_admin_referer('davidson_mod_' . $about);

    $back = wp_get_referer() ?: admin_url('admin.php?page=' . DAVIDSON_MENU);
    $done = '';

    if ($action === 'hold' && $about > 0) {
        if (davidson_hold_card($about)) {
            davidson_resolve_reports($about, 'held');
            $done = 'held';
        }
    } elseif ($action === 'release' && $about > 0) {
        if (davidson_release_card($about)) {
            davidson_resolve_reports($about, 'cleared');
            $done = 'released';
        }
    } elseif ($action === 'clear' && $about > 0) {
        // Nothing wrong with the card: settle the reports and leave it up.
        davidson_resolve_reports($about, 'cleared');
        davidson_log('report_cleared', $about);
        $done = 'cleared';
    }

    wp_safe_redirect(add_query_arg('davidson_done', $done, $back));
    exit;
}
add_action('admin_post_davidson_moderate', 'davidson_handle_moderation');

/** One button, as its own form, so each carries its own nonce. */
function davidson_mod_button(int $about, string $action, string $label, string $class = ''): void
{
    ?>
    <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>" style="display:inline">
        <?php wp_nonce_field('davidson_mod_' . $about); ?>
        <input type="hidden" name="action" value="davidson_moderate">
        <input type="hidden" name="davidson_mod" value="<?php echo esc_attr($action); ?>">
        <input type="hidden" name="about" value="<?php echo esc_attr((string) $about); ?>">
        <button type="submit" class="button <?php echo esc_attr($class); ?>">
            <?php echo esc_html($label); ?>
        </button>
    </form>
    <?php
}

function davidson_mod_notice(): void
{
    $done = isset($_GET['davidson_done']) ? sanitize_key((string) $_GET['davidson_done']) : '';
    $said = [
        'held'     => 'The card is off the board and the member has been told.',
        'released' => 'The card is back on the board and the member has been told.',
        'cleared'  => 'Marked as nothing to answer. The card stays on the board.',
    ];
    if (isset($said[$done])) {
        printf('<div class="notice notice-success is-dismissible"><p>%s</p></div>', esc_html($said[$done]));
    }
}

/* -------------------------------------------------------------------------
 * The screens
 * ---------------------------------------------------------------------- */

/** The card as the board shows it, so a decision is made on what people see. */
function davidson_admin_card_html(array $card): void
{
    $public = davidson_public_card($card);
    ?>
    <table class="widefat striped" style="max-width:52em">
        <tbody>
            <tr><th style="width:12em">Name</th><td><?php echo esc_html($public['name']); ?></td></tr>
            <tr><th>Discipline</th><td><?php echo esc_html(davidson_group_name($public['discipline_group'])); ?></td></tr>
            <tr><th>Role</th><td><?php echo esc_html($public['role']); ?></td></tr>
            <tr><th>Where</th><td><?php echo esc_html($public['region']); ?></td></tr>
            <tr><th>Hours</th><td><?php echo esc_html($public['hours']); ?></td></tr>
            <tr><th>About</th><td><?php echo nl2br(esc_html($public['bio'])); ?></td></tr>
            <?php if ($public['tags']) : ?>
                <tr><th>Tags</th><td><?php echo esc_html(implode(', ', $public['tags'])); ?></td></tr>
            <?php endif; ?>
            <?php if ($public['links']) : ?>
                <tr>
                    <th>Work</th>
                    <td>
                        <?php foreach ($public['links'] as $link) : ?>
                            <?php
                            // nofollow and a new tab: a moderator opening a
                            // link from a reported card should not pass this
                            // site's standing to it.
                            ?>
                            <div>
                                <a href="<?php echo esc_url((string) ($link['url'] ?? '')); ?>"
                                   rel="nofollow ugc noopener noreferrer" target="_blank">
                                    <?php echo esc_html((string) ($link['label'] ?? $link['url'] ?? '')); ?>
                                </a>
                            </div>
                        <?php endforeach; ?>
                    </td>
                </tr>
            <?php endif; ?>
            <tr>
                <th>On the board</th>
                <td>
                    <?php if (davidson_card_is_visible($card)) : ?>
                        Yes
                    <?php elseif ($card['moderation'] !== 'ok') : ?>
                        No, held
                    <?php elseif ((int) $card['published'] !== 1) : ?>
                        No, the member has taken it down
                    <?php else : ?>
                        No, it belongs to prize year <?php echo esc_html((string) $card['cycle']); ?>
                    <?php endif; ?>
                </td>
            </tr>
        </tbody>
    </table>
    <?php
}

/** What has happened to this person before, so a pattern is visible. */
function davidson_admin_history_html(int $user_id): void
{
    $events = davidson_log_for($user_id, 20);
    if (!$events) {
        return;
    }
    ?>
    <details style="margin:1em 0">
        <summary>Earlier activity (<?php echo count($events); ?>)</summary>
        <table class="widefat striped" style="max-width:52em;margin-top:0.5em">
            <tbody>
                <?php foreach ($events as $row) : ?>
                    <tr>
                        <td style="width:14em"><?php echo esc_html((string) $row['created_at']); ?></td>
                        <td><?php echo esc_html((string) $row['event']); ?></td>
                        <td><?php echo esc_html((string) $row['detail']); ?></td>
                    </tr>
                <?php endforeach; ?>
            </tbody>
        </table>
    </details>
    <?php
}

function davidson_reports_screen(): void
{
    if (!davidson_can_moderate()) {
        wp_die('You cannot moderate the board.', '', ['response' => 403]);
    }

    $open = davidson_find_reports('open');

    // Grouped by card, because three reports about one person is one
    // decision, and reading them together is how you tell a real problem
    // from one person with a grievance.
    $by_card = [];
    foreach ($open as $report) {
        $by_card[(int) $report['about_id']][] = $report;
    }

    echo '<div class="wrap">';
    echo '<h1>Reports</h1>';
    davidson_mod_notice();

    if (!$by_card) {
        echo '<p>Nothing to look at.</p>';
        echo '<p><a href="' . esc_url(admin_url('admin.php?page=davidson-held')) . '">See held cards</a></p>';
        echo '</div>';
        return;
    }

    foreach ($by_card as $about_id => $reports) {
        $card = davidson_get_card($about_id);
        echo '<hr>';

        if (!$card) {
            // The account went between the report and now, so there is
            // nothing to act on and the reports should not sit here forever.
            printf(
                '<h2>A card that no longer exists</h2><p>%s</p>',
                esc_html(sprintf('%d report(s) about an account that has since been deleted.', count($reports)))
            );
            davidson_mod_button($about_id, 'clear', 'Dismiss these');
            continue;
        }

        printf('<h2>%s</h2>', esc_html($card['name']));
        davidson_admin_card_html($card);

        echo '<h3>What was said</h3>';
        foreach ($reports as $report) {
            printf(
                '<blockquote style="border-left:3px solid #c3c4c7;padding-left:1em;margin-left:0">'
                . '<p>%s</p><p><small>%s%s</small></p></blockquote>',
                nl2br(esc_html((string) $report['reason'])),
                esc_html((string) $report['created_at']),
                $report['reporter_id']
                    ? esc_html(', from ' . davidson_person_label((int) $report['reporter_id']))
                    : ', from someone not signed in'
            );
        }

        davidson_admin_history_html($about_id);

        echo '<p>';
        if ($card['moderation'] === 'ok') {
            davidson_mod_button($about_id, 'hold', 'Take this card off the board', 'button-primary');
            echo ' ';
            davidson_mod_button($about_id, 'clear', 'Nothing to answer');
        } else {
            echo '<em>This card is already held. </em>';
            davidson_mod_button($about_id, 'release', 'Put it back on the board');
        }
        echo '</p>';
    }

    echo '</div>';
}

function davidson_held_screen(): void
{
    if (!davidson_can_moderate()) {
        wp_die('You cannot moderate the board.', '', ['response' => 403]);
    }

    $cards = davidson_held_cards();

    echo '<div class="wrap">';
    echo '<h1>Held cards</h1>';
    davidson_mod_notice();
    echo '<p>Cards taken off the board. The accounts are unchanged and nothing has been deleted.</p>';

    if (!$cards) {
        echo '<p>No cards are held.</p></div>';
        return;
    }

    foreach ($cards as $card) {
        echo '<hr>';
        printf('<h2>%s</h2>', esc_html($card['name']));
        davidson_admin_card_html($card);

        $reports = davidson_reports_about((int) $card['id']);
        if ($reports) {
            printf('<p><small>%s</small></p>', esc_html(sprintf('%d report(s) on file.', count($reports))));
        }

        davidson_admin_history_html((int) $card['id']);

        echo '<p>';
        davidson_mod_button((int) $card['id'], 'release', 'Put it back on the board', 'button-primary');
        echo '</p>';
    }

    echo '</div>';
}

function davidson_activity_screen(): void
{
    if (!davidson_can_moderate()) {
        wp_die('You cannot moderate the board.', '', ['response' => 403]);
    }

    $events = davidson_recent_events();

    echo '<div class="wrap">';
    echo '<h1>Activity</h1>';
    echo '<p>What the board has done, newest first. It records that something happened and to whom, '
        . 'never what was said: the text of an introduction is not kept.</p>';

    if (!$events) {
        echo '<p>Nothing yet.</p></div>';
        return;
    }

    echo '<table class="widefat striped"><thead><tr>'
        . '<th>When</th><th>What</th><th>Who it was about</th><th>Who did it</th><th>Detail</th>'
        . '</tr></thead><tbody>';

    foreach ($events as $row) {
        printf(
            '<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td>%s</td></tr>',
            esc_html((string) $row['created_at']),
            esc_html((string) $row['event']),
            $row['subject_id'] ? esc_html(davidson_person_label((int) $row['subject_id'])) : '<em>removed</em>',
            $row['actor_id'] ? esc_html(davidson_person_label((int) $row['actor_id'])) : '—',
            esc_html((string) $row['detail'])
        );
    }

    echo '</tbody></table></div>';
}

/** A person's name for an admin screen, or what is left of them. */
function davidson_person_label(int $user_id): string
{
    $user = get_userdata($user_id);
    if (!$user) {
        // The log and the reports outlive the account on purpose.
        return 'deleted account';
    }
    return (string) $user->display_name;
}

/* -------------------------------------------------------------------------
 * Opening a prize year
 * ---------------------------------------------------------------------- */

function davidson_handle_open_cycle(): void
{
    if (!davidson_can_moderate()) {
        wp_die('You cannot moderate the board.', '', ['response' => 403]);
    }

    $next = isset($_POST['next']) ? (int) $_POST['next'] : 0;
    check_admin_referer('davidson_open_cycle_' . $next);

    $back = admin_url('admin.php?page=davidson-cycle');

    // Typing the year is the confirmation. A single button for something that
    // deletes people's records is one mis-click; typing 2027 is a sentence
    // the person has to mean.
    $typed = isset($_POST['confirm_year']) ? (int) $_POST['confirm_year'] : 0;
    if ($typed !== $next) {
        wp_safe_redirect(add_query_arg('davidson_cycle_err', 'confirm', $back));
        exit;
    }

    $result = davidson_open_cycle($next, !empty($_POST['ask']));
    if (empty($result['ok'])) {
        wp_safe_redirect(add_query_arg('davidson_cycle_err', 'forward', $back));
        exit;
    }

    wp_safe_redirect(add_query_arg([
        'davidson_opened'  => (int) $result['to'],
        'davidson_deleted' => (int) $result['deleted'],
        'davidson_asked'   => (int) $result['asked'],
        'davidson_invites' => (int) $result['invitations'],
    ], $back));
    exit;
}
add_action('admin_post_davidson_open_cycle', 'davidson_handle_open_cycle');

/** A list of people, for the dry run. */
function davidson_cycle_list_html(array $cards, string $empty): void
{
    if (!$cards) {
        printf('<p><em>%s</em></p>', esc_html($empty));
        return;
    }
    echo '<table class="widefat striped" style="max-width:52em"><thead><tr>'
        . '<th>Name</th><th>Last listed</th><th>Cycles missed</th><th>Last confirmed</th>'
        . '</tr></thead><tbody>';
    foreach ($cards as $card) {
        printf(
            '<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td></tr>',
            esc_html((string) $card['name']),
            esc_html((string) ($card['cycle'] ?: '—')),
            esc_html((string) ($card['missed'] ?? 0)),
            esc_html($card['confirmed_at'] !== '' ? substr((string) $card['confirmed_at'], 0, 10) : 'never')
        );
    }
    echo '</tbody></table>';
}

function davidson_cycle_screen(): void
{
    if (!davidson_can_moderate()) {
        wp_die('You cannot moderate the board.', '', ['response' => 403]);
    }

    $open = davidson_current_cycle();
    $next = isset($_GET['next']) ? (int) $_GET['next'] : $open + 1;
    if ($next <= $open) {
        $next = $open + 1;
    }

    echo '<div class="wrap">';
    echo '<h1>Prize year</h1>';

    $err = isset($_GET['davidson_cycle_err']) ? sanitize_key((string) $_GET['davidson_cycle_err']) : '';
    if ($err === 'confirm') {
        echo '<div class="notice notice-error"><p>Nothing was changed: the year you typed did not match.</p></div>';
    } elseif ($err === 'forward') {
        echo '<div class="notice notice-error"><p>Nothing was changed: a prize year can only move forward.</p></div>';
    }

    if (isset($_GET['davidson_opened'])) {
        printf(
            '<div class="notice notice-success is-dismissible"><p>%s</p></div>',
            esc_html(sprintf(
                'Prize year %d is open. %d entries deleted, %d unanswered invitations cleared, %d people asked to confirm.',
                (int) $_GET['davidson_opened'],
                (int) ($_GET['davidson_deleted'] ?? 0),
                (int) ($_GET['davidson_invites'] ?? 0),
                (int) ($_GET['davidson_asked'] ?? 0)
            ))
        );
    }

    printf('<p>The board is showing prize year <strong>%d</strong>.</p>', $open);

    $plan = davidson_cycle_plan($next);

    echo '<h2>What opening ' . esc_html((string) $next) . ' would do</h2>';
    echo '<p>Nothing below has happened. This is what the board would do if you opened it.</p>';

    printf('<h3>Deleted (%d)</h3>', count($plan['deleting']));
    echo '<p>Entries that will have missed ' . esc_html((string) DAVIDSON_DORMANT_LIMIT)
        . ' prize years without being confirmed. The notice tells people this happens. '
        . 'The account, the card and any report about it go. <strong>This cannot be undone.</strong></p>';
    davidson_cycle_list_html($plan['deleting'], 'Nobody.');

    printf('<h3>Carried over (%d)</h3>', count($plan['carried']));
    echo '<p>Kept, and asked again. They are off the board until they confirm.</p>';
    davidson_cycle_list_html($plan['carried'], 'Nobody.');

    printf('<h3>Already on %d (%d)</h3>', $next, count($plan['current']));
    davidson_cycle_list_html($plan['current'], 'Nobody yet.');

    ?>
    <hr>
    <h2>Open prize year <?php echo esc_html((string) $next); ?></h2>
    <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>">
        <?php wp_nonce_field('davidson_open_cycle_' . $next); ?>
        <input type="hidden" name="action" value="davidson_open_cycle">
        <input type="hidden" name="next" value="<?php echo esc_attr((string) $next); ?>">

        <p>
            <label for="confirm_year">
                Type <strong><?php echo esc_html((string) $next); ?></strong> to confirm.
            </label><br>
            <input type="text" id="confirm_year" name="confirm_year" inputmode="numeric"
                   autocomplete="off" style="max-width:8em">
        </p>

        <p>
            <label>
                <input type="checkbox" name="ask" value="1" checked>
                Email everyone carried over and ask them to confirm
                (<?php echo esc_html((string) count($plan['carried'])); ?> people)
            </label>
        </p>

        <p>
            <button type="submit" class="button button-primary">
                Open <?php echo esc_html((string) $next); ?>
                <?php if ($plan['deleting']) : ?>
                    and delete <?php echo esc_html((string) count($plan['deleting'])); ?> entries
                <?php endif; ?>
            </button>
        </p>
    </form>
    <?php

    echo '</div>';
}
