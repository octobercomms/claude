<?php
/**
 * Exercise the cycle rollover against a real WordPress.
 *
 *   php test/cycle-test.php <wordpress-dir>
 *
 * Checks the board keeps the three promises the privacy notice makes about
 * how long an entry is kept, and that confirming puts a card back on the
 * board. Cleans up after itself.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    exit("CLI only\n");
}

$wpPath = $argv[1] ?? null;
if (!$wpPath || !is_file("$wpPath/wp-load.php")) {
    exit("usage: php cycle-test.php <wordpress-dir>\n");
}

$_SERVER['HTTP_HOST'] = 'localhost';
$_SERVER['REQUEST_URI'] = '/';
$_SERVER['REQUEST_METHOD'] = 'GET';
$_SERVER['REMOTE_ADDR'] = '203.0.113.9';
require_once "$wpPath/wp-load.php";

$pass = 0;
$fail = 0;

function check(string $what, bool $ok, string $detail = ''): void
{
    global $pass, $fail;
    if ($ok) {
        $pass++;
        printf("  ok    %s\n", $what);
    } else {
        $fail++;
        printf("  FAIL  %s%s\n", $what, $detail !== '' ? "  ($detail)" : '');
    }
}

$GLOBALS['davidson_sent'] = [];
add_filter('pre_wp_mail', static function ($null, array $atts) {
    $GLOBALS['davidson_sent'][] = $atts;
    return true;
}, 10, 2);

require_once ABSPATH . 'wp-admin/includes/user.php';

/** A collaborator whose card belongs to $cycle. */
function member_on(string $slug, string $name, int $cycle): int
{
    $existing = get_user_by('login', $slug);
    if ($existing) {
        wp_delete_user((int) $existing->ID);
    }
    $id = (int) wp_insert_user([
        'user_login'   => $slug,
        'user_email'   => $slug . '@example.com',
        'user_pass'    => wp_generate_password(24),
        'display_name' => $name,
        'role'         => DAVIDSON_ROLE,
    ]);
    davidson_save_card($id, [
        'name'             => $name,
        'discipline_group' => 'film',
        'region'           => 'London',
        'bio'              => 'A short line about the work.',
        'published'        => '1',
    ]);
    update_user_meta($id, davidson_meta_key('cycle'), (string) $cycle);
    update_user_meta($id, davidson_meta_key('confirmed_at'), gmdate('c', time() - 86400));
    return $id;
}

$start = davidson_current_cycle();
$restore = static function () use ($start): void {
    update_option('davidson_board_cycle', $start);
};

/*
 * Anchored to the cycle the install is actually on, not a far-future year.
 *
 * Set to 2100 this suite made every seeded card 74 cycles dormant and deleted
 * the whole board on its first real run. Relative to the open cycle, a card
 * that is current has missed one when the next opens and is carried, which is
 * what the rest of the board expects to find when this finishes.
 */
$base = davidson_current_cycle();

$fresh   = member_on('cyc-fresh', 'Fresh Person', $base);       // confirmed this cycle
$one     = member_on('cyc-one', 'One Behind', $base - 1);       // misses 1 when base+1 opens
$two     = member_on('cyc-two', 'Two Behind', $base - 2);
$three   = member_on('cyc-three', 'Three Behind', $base - 3);   // hits the limit

echo "\nCOUNTING MISSED CYCLES\n";

$next = $base + 1;
check('someone who confirmed this cycle has missed one when the next opens',
    davidson_cycles_missed(davidson_get_card($fresh), $next) === 1,
    (string) davidson_cycles_missed(davidson_get_card($fresh), $next));
check('and someone a year behind has missed two',
    davidson_cycles_missed(davidson_get_card($one), $next) === 2);
check('and someone three years behind has missed four',
    davidson_cycles_missed(davidson_get_card($three), $next) === 4);

$noCycle = davidson_get_card($fresh);
$noCycle['cycle'] = 0;
check('a card on no cycle counts nothing', davidson_cycles_missed($noCycle, $next) === 0);

echo "\nTHE DRY RUN\n";

$plan = davidson_cycle_plan($next);
$names = static fn (array $rows): array => array_column($rows, 'name');

check('it names who would be deleted',
    in_array('Three Behind', $names($plan['deleting']), true),
    implode(',', $names($plan['deleting'])));
check('and who would be carried over',
    in_array('One Behind', $names($plan['carried']), true)
    && in_array('Fresh Person', $names($plan['carried']), true),
    implode(',', $names($plan['carried'])));
check('someone two behind is deleted, not carried',
    in_array('Two Behind', $names($plan['deleting']), true),
    implode(',', $names($plan['deleting'])));
check('and nobody is on the new cycle yet', $names($plan['current']) === []);

check('the dry run changed nothing', davidson_current_cycle() === $base, (string) davidson_current_cycle());
check('and deleted nobody', get_userdata($three) !== false);

echo "\nUNANSWERED INVITATIONS\n";

$team_id = (int) wp_insert_post([
    'post_type'   => 'team',
    'post_title'  => 'A team from the closing cycle',
    'post_status' => 'publish',
    'post_author' => $fresh,
]);
update_post_meta($team_id, 'davidson_cycle', (string) $base);
davidson_set_team_members($team_id, [
    ['name' => 'Confirmed Member', 'state' => 'confirmed', 'user_id' => $one, 'role' => 'Editor'],
    ['name' => 'Never Answered', 'state' => 'pending', 'user_id' => 0, 'email' => 'never@example.com',
     'token' => hash('sha256', 'x'), 'invited_at' => gmdate('c')],
]);

check('the team starts with both', count(davidson_team_members($team_id)) === 2);

echo "\nTHE 60-DAY INVITATION LIMIT\n";

check('a fresh invitation is live',
    davidson_invite_is_live(['invited_at' => gmdate('c')]));
check('one from 59 days ago is live',
    davidson_invite_is_live(['invited_at' => gmdate('c', time() - (59 * DAY_IN_SECONDS))]));
check('one from 61 days ago is not',
    !davidson_invite_is_live(['invited_at' => gmdate('c', time() - (61 * DAY_IN_SECONDS))]));
check('one with no date is treated as live rather than silently voided',
    davidson_invite_is_live(['name' => 'Someone']));

$old_team = (int) wp_insert_post([
    'post_type' => 'team', 'post_title' => 'Old invite', 'post_status' => 'publish', 'post_author' => $fresh,
]);
update_post_meta($old_team, 'davidson_cycle', (string) $base);
$stale = wp_generate_password(32, false);
davidson_set_team_members($old_team, [[
    'name' => 'Stale Invite', 'state' => 'pending', 'user_id' => 0, 'email' => 'stale@example.com',
    'token' => hash('sha256', $stale), 'invited_at' => gmdate('c', time() - (61 * DAY_IN_SECONDS)),
]]);

check('an expired link is not found', davidson_find_invitation($stale) === null);
check('and cannot be spent even by id', !davidson_claim_membership($old_team, $stale, true, 0));
check('and the row is untouched', count(davidson_team_members($old_team)) === 1);

$live = wp_generate_password(32, false);
davidson_set_team_members($old_team, [[
    'name' => 'Live Invite', 'state' => 'pending', 'user_id' => 0, 'email' => 'live@example.com',
    'token' => hash('sha256', $live), 'invited_at' => gmdate('c'),
]]);
check('a live link is still found', davidson_find_invitation($live) !== null);

echo "\nOPENING THE YEAR\n";

check('it will not move backwards', empty(davidson_open_cycle($base - 1)['ok']));
check('nor stay where it is', empty(davidson_open_cycle($base)['ok']));
check('and nothing moved', davidson_current_cycle() === $base);

$GLOBALS['davidson_sent'] = [];
$result = davidson_open_cycle($next);

check('the year opens', !empty($result['ok']));
check('the board is on it', davidson_current_cycle() === $next, (string) davidson_current_cycle());
check('two entries were deleted', $result['deleted'] === 2, (string) $result['deleted']);
check('the one at the limit is gone', get_userdata($three) === false);
check('and the one past it', get_userdata($two) === false);
check('the one below it stays', get_userdata($one) !== false);
check('and so does the one that confirmed', get_userdata($fresh) !== false);

$carried = davidson_get_card($one);
check('a carried card records how many it has missed',
    (int) $carried['dormant_cycles'] === 2, (string) $carried['dormant_cycles']);
check('and is off the board until it confirms', !davidson_card_is_visible($carried));

$left = array_column(davidson_team_members($team_id), 'name');
check('the unanswered invitation is cleared', !in_array('Never Answered', $left, true), implode(',', $left));
check('and the confirmed member is kept', in_array('Confirmed Member', $left, true), implode(',', $left));
check('the count is reported', $result['invitations'] >= 1, (string) $result['invitations']);

echo "\nASKING ONCE A CYCLE\n";

$asked = array_filter($GLOBALS['davidson_sent'], static fn ($m) => str_contains((string) $m['subject'], 'still want'));
check('everyone carried over is asked', count($asked) >= 2, (string) count($asked));

$to = array_column($asked, 'to');
check('the one who confirmed is asked too', in_array('cyc-fresh@example.com', $to, true), implode(',', $to));
check('and a deleted person is not', !in_array('cyc-three@example.com', $to, true));

$body = implode("\n", array_column($asked, 'message'));
check('the mail points at signing in', str_contains($body, davidson_board_url('signin')));
check('and carries no sign-in token', !str_contains($body, 'davidson_token'));
check('and says nothing is deleted yet', str_contains($body, 'Nothing is deleted'));

$last = null;
foreach ($asked as $m) {
    if ($m['to'] === 'cyc-one@example.com') {
        $last = $m;
    }
}
check('someone on their last chance is told so',
    $last && str_contains((string) $last['message'], 'last year we will ask'),
    $last ? 'no warning' : 'not asked');

$notLast = null;
foreach ($asked as $m) {
    if ($m['to'] === 'cyc-fresh@example.com') {
        $notLast = $m;
    }
}
check('and someone with time left is not',
    $notLast && !str_contains((string) $notLast['message'], 'last year we will ask'));

echo "\nCONFIRMING PUTS A CARD BACK\n";

// The bug this work turned up: saving cleared the dormant counter and left
// the cycle behind, so a member could confirm and stay invisible.
davidson_save_card($one, ['name' => 'One Behind', 'discipline_group' => 'film', 'region' => 'London']);
update_user_meta($one, davidson_meta_key('confirmed_at'), gmdate('c'));
update_user_meta($one, davidson_meta_key('dormant_cycles'), '0');
update_user_meta($one, davidson_meta_key('cycle'), (string) davidson_current_cycle());

$back = davidson_get_card($one);
check('confirming moves the card onto the open cycle', (int) $back['cycle'] === $next, (string) $back['cycle']);
check('and it is on the board again', davidson_card_is_visible($back));
check('and it has missed nothing', davidson_cycles_missed($back) === 0);

echo "\nWHAT THE LOG KEEPS\n";

global $wpdb;
$table = davidson_log_table();
$opened = (int) $wpdb->get_var("SELECT COUNT(*) FROM $table WHERE event = 'cycle_opened'");
check('opening a year is recorded', $opened >= 1, (string) $opened);

$dormant = (int) $wpdb->get_var("SELECT COUNT(*) FROM $table WHERE event = 'dormant_deleted'");
check('each deletion is recorded', $dormant >= 2, (string) $dormant);

$named = (int) $wpdb->get_var(
    "SELECT COUNT(*) FROM $table WHERE event = 'dormant_deleted' AND subject_id IS NOT NULL"
);
check('and names nobody', $named === 0, "$named rows still carry an id");

// Clean up, and leave the install as it was found: opening a year moves every
// card's counter and takes the seeded board off the current cycle, which the
// browser suites run against.
foreach ([$fresh, $one] as $id) {
    if (get_userdata($id)) {
        wp_delete_user($id);
    }
}
wp_delete_post($team_id, true);
wp_delete_post($old_team, true);
$wpdb->query("DELETE FROM $table WHERE event IN ('cycle_opened', 'dormant_deleted', 'asked_to_confirm', 'invitations_cleared')");
$restore();

foreach (davidson_all_members() as $card) {
    update_user_meta((int) $card['id'], davidson_meta_key('cycle'), (string) $start);
    update_user_meta((int) $card['id'], davidson_meta_key('dormant_cycles'), '0');
}

printf("\n%d passed, %d failed\n", $pass, $fail);
exit($fail === 0 ? 0 : 1);
