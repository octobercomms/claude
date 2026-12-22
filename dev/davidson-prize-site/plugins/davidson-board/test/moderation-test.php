<?php
/**
 * Exercise moderation end to end against a real WordPress.
 *
 *   php test/moderation-test.php <wordpress-dir>
 *
 * Drives the same functions the admin screens do, in the order a moderator
 * meets them: a report arrives, it is read, a card is held, the member is
 * told, the card comes back. Cleans up after itself.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    exit("CLI only\n");
}

$wpPath = $argv[1] ?? null;
if (!$wpPath || !is_file("$wpPath/wp-load.php")) {
    exit("usage: php moderation-test.php <wordpress-dir>\n");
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

/** Make a collaborator with a card on the board. */
function make_member(string $slug, string $name): int
{
    $id = wp_insert_user([
        'user_login'   => $slug,
        'user_email'   => $slug . '@example.com',
        'user_pass'    => wp_generate_password(24),
        'display_name' => $name,
        'role'         => DAVIDSON_ROLE,
    ]);
    davidson_save_card((int) $id, [
        'name'             => $name,
        'discipline_group' => 'film',
        'region'           => 'London',
        'bio'              => 'A short line about the work.',
        'cycle'            => (string) davidson_current_cycle(),
        'published'        => '1',
    ]);
    return (int) $id;
}

// Start from a clean slate so a previous run cannot make this one pass.
global $wpdb;
$wpdb->query("DELETE FROM " . davidson_report_table());
foreach (['mod-subject', 'mod-reporter', 'mod-other'] as $slug) {
    $existing = get_user_by('login', $slug);
    if ($existing) {
        require_once ABSPATH . 'wp-admin/includes/user.php';
        wp_delete_user((int) $existing->ID);
    }
}

$subject = make_member('mod-subject', 'Reported Person');
$reporter = make_member('mod-reporter', 'Reporting Person');
$other = make_member('mod-other', 'Unrelated Person');

echo "\nA REPORT ARRIVES\n";

check('nothing is open to begin with', davidson_open_report_count() === 0, (string) davidson_open_report_count());

$report_id = davidson_add_report($subject, "This card copies another practice's project text word for word.", $reporter);
check('a report is stored', $report_id > 0, (string) $report_id);
check('and it is open', davidson_open_report_count() === 1, (string) davidson_open_report_count());

check('an empty reason is refused', davidson_add_report($subject, '   ', $reporter) === 0);
check('a report about nobody is refused', davidson_add_report(0, 'something', $reporter) === 0);

$anon = davidson_add_report($subject, 'Reported by someone not signed in.', null);
check('someone not signed in can report', $anon > 0, (string) $anon);

$open = davidson_find_reports('open');
check('both reports are listed', count($open) === 2, (string) count($open));
check('newest first', (int) $open[0]['id'] > (int) $open[1]['id']);
check('the text is kept as written', str_contains((string) $open[1]['reason'], 'word for word'));
check('the reporter is recorded', (int) $open[1]['reporter_id'] === $reporter);
check('and absent when there was none', $open[0]['reporter_id'] === null || (int) $open[0]['reporter_id'] === 0);

$about = davidson_reports_about($subject);
check('both are found by the card they are about', count($about) === 2, (string) count($about));
check('and none for an unrelated card', davidson_reports_about($other) === []);

echo "\nTHE CARD IS STILL UP WHILE IT IS LOOKED AT\n";

$card = davidson_get_card($subject);
check('a reported card stays on the board until someone decides', davidson_card_is_visible($card));
$ids = array_column(davidson_find_cards(['number' => 100]), 'id');
check('and is still in the board query', in_array($subject, $ids, true));

echo "\nHOLDING A CARD\n";

$GLOBALS['davidson_sent'] = [];
check('holding works', davidson_hold_card($subject));

$card = davidson_get_card($subject);
check('the card is marked held', $card['moderation'] === 'held', $card['moderation']);
check('and is off the board', !davidson_card_is_visible($card));

$ids = array_column(davidson_find_cards(['number' => 100]), 'id');
check('and gone from the board query', !in_array($subject, $ids, true));

check('the member is told', count($GLOBALS['davidson_sent']) === 1, (string) count($GLOBALS['davidson_sent']));
$mail = $GLOBALS['davidson_sent'][0] ?? ['to' => '', 'message' => ''];
check('at their own address', $mail['to'] === 'mod-subject@example.com', (string) $mail['to']);
check('and told nothing was deleted', str_contains((string) $mail['message'], 'nothing has been deleted'));
check('and not told what was said about them', !str_contains((string) $mail['message'], 'word for word'));

$held = array_column(davidson_held_cards(), 'id');
check('the card is on the held list', in_array($subject, $held, true));
check('and an untouched card is not', !in_array($other, $held, true));

echo "\nSETTLING THE REPORTS\n";

$settled = davidson_resolve_reports($subject, 'held');
check('both open reports settle together', $settled === 2, (string) $settled);
check('nothing is left open', davidson_open_report_count() === 0, (string) davidson_open_report_count());

$about = davidson_reports_about($subject, 'held');
check('they are marked held', count($about) === 2, (string) count($about));
check('with a time', $about[0]['resolved_at'] !== null && $about[0]['resolved_at'] !== '');

check('an invented outcome is refused', davidson_resolve_reports($subject, 'nonsense') === 0);

echo "\nPUTTING IT BACK\n";

$GLOBALS['davidson_sent'] = [];
check('releasing works', davidson_release_card($subject));

$card = davidson_get_card($subject);
check('the card is back on the board', davidson_card_is_visible($card));
$ids = array_column(davidson_find_cards(['number' => 100]), 'id');
check('and back in the board query', in_array($subject, $ids, true));
check('the member is told', count($GLOBALS['davidson_sent']) === 1, (string) count($GLOBALS['davidson_sent']));
check('the held list is empty again', !in_array($subject, array_column(davidson_held_cards(), 'id'), true));

echo "\nWHAT THE LOG RECORDS\n";

$events = array_column(davidson_log_for($subject), 'event');
check('holding is logged', in_array('held', $events, true), implode(',', $events));
check('releasing is logged', in_array('released', $events, true), implode(',', $events));

$detail = array_column(davidson_log_for($subject), 'detail');
check('the log keeps no free text from a report', !in_array('word for word', $detail, true));
$joined = implode(' ', $detail);
check('and nothing of what was said', !str_contains($joined, 'word for word'), $joined);

echo "\nWHAT A SUBJECT ACCESS REQUEST RETURNS\n";

$export = davidson_privacy_exporter('mod-subject@example.com');
$groups = array_column($export['data'], 'group_id');
check('reports are disclosed', in_array('davidson-board-reports', $groups, true), implode(',', $groups));

$report_group = null;
foreach ($export['data'] as $group) {
    if ($group['group_id'] === 'davidson-board-reports') {
        $report_group = $group;
    }
}
$values = implode(' ', array_column($report_group['data'] ?? [], 'value'));
check('that a report was made', str_contains($values, 'A report was made'), $values);
check('and what came of it', str_contains($values, 'taken off the board'), $values);
check('but not the words used', !str_contains($values, 'word for word'), $values);
check('and not who wrote them', !str_contains($values, 'Reporting Person'), $values);

echo "\nERASING\n";

// A report the subject made about somebody else, to check it survives them.
$by_subject = davidson_add_report($other, 'A report this person made about someone else.', $subject);
check('the subject has reported someone else', $by_subject > 0);

davidson_privacy_eraser('mod-subject@example.com');

check('the account is gone', get_userdata($subject) === false);
check('reports about them are deleted', davidson_reports_about($subject) === []);

$kept = davidson_reports_about($other);
check('a report they made about someone else survives', count($kept) === 1, (string) count($kept));
check('with their account taken off it', $kept[0]['reporter_id'] === null || (int) $kept[0]['reporter_id'] === 0);
check('and the words still there', str_contains((string) $kept[0]['reason'], 'about someone else'));

echo "\nFORGETTING SETTLED REPORTS\n";

// Backdate a settled report past the keep period and a fresh one inside it.
$old = davidson_add_report($other, 'Old and settled.', null);
davidson_resolve_reports($other, 'cleared');
$wpdb->update(
    davidson_report_table(),
    ['resolved_at' => gmdate('Y-m-d H:i:s', time() - ((DAVIDSON_REPORT_KEEP_DAYS + 5) * DAY_IN_SECONDS))],
    ['id' => $old]
);
$recent = davidson_add_report($other, 'Recent and still open.', null);

$purged = davidson_purge_old_reports();
check('an old settled report is deleted', $purged >= 1, (string) $purged);

$left = array_column(davidson_reports_about($other), 'id');
check('and the open one is kept', in_array($recent, array_map('intval', $left), true));
check('an open report is never purged by age', davidson_open_report_count() >= 1);

echo "\nWHO CAN DO THIS\n";

check('an administrator can moderate', davidson_can_moderate(1));
check('a collaborator cannot', !davidson_can_moderate($other));
check('and nobody signed out cannot', !davidson_can_moderate(0));

/*
 * The handler's own guard.
 *
 * In the browser a collaborator never reaches it: davidson_block_admin_access
 * redirects them on admin_init, which runs before admin_post_*. That makes the
 * guard below the only thing standing between a signed-in member and a hold if
 * that redirect is ever narrowed, so it is worth testing rather than assuming.
 *
 * wp_die exits, so it is turned into an exception for the length of the check.
 */
add_filter('wp_die_handler', static fn () => static function ($message) {
    throw new RuntimeException(is_string($message) ? $message : 'died');
});

$_POST = ['davidson_mod' => 'hold', 'about' => (string) $other];
wp_set_current_user($other);

$refused = false;
$message = '';
try {
    davidson_handle_moderation();
} catch (RuntimeException $e) {
    $refused = true;
    $message = $e->getMessage();
}

check('the handler refuses a collaborator on its own', $refused, 'it ran');
check('and says why', str_contains($message, 'cannot moderate'), $message);

$untouched = davidson_get_card($other);
check('and the card is untouched', $untouched['moderation'] === 'ok', $untouched['moderation']);

wp_set_current_user(0);
$_POST = [];
remove_all_filters('wp_die_handler');

// Clean up.
require_once ABSPATH . 'wp-admin/includes/user.php';
foreach ([$reporter, $other] as $id) {
    if (get_userdata($id)) {
        wp_delete_user($id);
    }
}
$wpdb->query("DELETE FROM " . davidson_report_table());

printf("\n%d passed, %d failed\n", $pass, $fail);
exit($fail === 0 ? 0 : 1);
