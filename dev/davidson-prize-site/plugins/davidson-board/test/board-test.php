<?php
/**
 * Exercise the board end to end against a real WordPress.
 *
 *   php test/board-test.php <wordpress-dir>
 *
 * Not a unit test suite: it drives the same functions the pages will, in the
 * order a member meets them, and says what broke. It cleans up after itself,
 * so it can be run against the working install repeatedly.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    exit("CLI only\n");
}

$wpPath = $argv[1] ?? null;
if (!$wpPath || !is_file("$wpPath/wp-load.php")) {
    exit("usage: php board-test.php <wordpress-dir>\n");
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

// Mail goes nowhere in the test, but what would have been sent is captured so
// the sign-in link can be followed exactly as a member would.
$GLOBALS['davidson_sent'] = [];
add_filter('pre_wp_mail', static function ($null, array $atts) {
    $GLOBALS['davidson_sent'][] = $atts;
    return true;
}, 10, 2);

echo "\nFIELD RULES\n";

check('a name is required', !davidson_card_fields(['discipline_group' => 'film', 'region' => 'London'])['ok']);
check('a discipline must be one of the seven', !davidson_card_fields(['name' => 'A', 'discipline_group' => 'nope', 'region' => 'London'])['ok']);
check('a full card passes', davidson_card_fields(['name' => 'A', 'discipline_group' => 'film', 'region' => 'London'])['ok']);

$long = davidson_clean(str_repeat('x', 500), DAVIDSON_LIMITS['name']);
check('a name is cut to its limit', mb_strlen($long) === DAVIDSON_LIMITS['name'], (string) mb_strlen($long));
check('control characters are stripped', davidson_clean("a\x07\x00b", 40) === 'a b', davidson_clean("a\x07\x00b", 40));
check('runs of whitespace collapse', davidson_clean("a      b", 40) === 'a b');
check('paragraphs survive a bio', str_contains(davidson_clean_multiline("one\n\ntwo", 100), "\n\n"));
check('a bio loses a third blank line', !str_contains(davidson_clean_multiline("one\n\n\n\ntwo", 100), "\n\n\n"));

check('http is refused', davidson_link_list([['url' => 'http://example.com']]) === []);
check('https is kept', count(davidson_link_list([['url' => 'https://example.com/work']])) === 1);
check('credentials in a URL are refused', davidson_link_list([['url' => 'https://u:p@example.com']]) === []);
check('a host with no dot is refused', davidson_link_list([['url' => 'https://localhost']]) === []);
check('a missing label falls back to the host', (davidson_link_list([['url' => 'https://www.example.com/a']])[0]['label'] ?? '') === 'example.com');
check('links stop at three', count(davidson_link_list(array_fill(0, 9, ['url' => 'https://example.com']))) === 3);
check('tags stop at six', count(davidson_tag_list(array_map(static fn ($i) => "tag$i", range(1, 20)))) === 6);
check('a repeated tag is dropped', davidson_tag_list(['a', 'a', 'b']) === ['a', 'b']);

check('an address is lowercased', davidson_email_key('  Person@Example.COM ') === 'person@example.com');
check('rubbish is refused', davidson_email_key('not-an-address') === '');
check('an address with no dot in the host is refused', davidson_email_key('a@b') === '');

echo "\nA CARD ON AN ACCOUNT\n";

$email = 'board-test-' . wp_generate_password(6, false) . '@example.com';
$user_id = wp_insert_user([
    'user_login'   => 'boardtest' . wp_generate_password(6, false),
    'user_email'   => $email,
    'user_pass'    => wp_generate_password(20),
    'display_name' => 'Test Person',
    'role'         => DAVIDSON_ROLE,
]);
check('a collaborator account is created', !is_wp_error($user_id), is_wp_error($user_id) ? $user_id->get_error_message() : '');
if (is_wp_error($user_id)) {
    exit(1);
}
$user_id = (int) $user_id;

check('the role carries the board capability', davidson_is_collaborator($user_id));
check('the role does not carry moderation', !davidson_can_moderate($user_id));

$fields = davidson_card_fields([
    'name'             => 'Test Person',
    'discipline_group' => 'film',
    'region'           => 'London',
    'role'             => 'Documentary director',
    'hours'            => '4-8 hrs/wk',
    'bio'              => "First line.\n\nSecond line.",
    'tags'             => ['documentary', 'housing'],
    'links'            => [['url' => 'https://example.com/reel', 'label' => 'Reel']],
    'consent_marketing' => true,
]);
check('the card validates', $fields['ok'], implode(', ', $fields['errors']));

davidson_save_card($user_id, $fields['value']);
update_user_meta($user_id, davidson_meta_key('cycle'), (string) davidson_current_cycle());

$card = davidson_get_card($user_id);
check('the card reads back', $card !== null);
check('the discipline survives', $card['discipline_group'] === 'film');
check('the tags survive as a list', $card['tags'] === ['documentary', 'housing']);
check('the link survives whole', ($card['links'][0]['url'] ?? '') === 'https://example.com/reel');
check('the bio keeps its paragraph', str_contains($card['bio'], "\n\n"));
check('published defaults to shown', $card['published'] === 1);
check('moderation defaults to ok', $card['moderation'] === 'ok');
check('status defaults to available', $card['status'] === 'available');
check('consent is recorded', $card['consent_marketing'] === 1);

check('a visible card is visible', davidson_card_is_visible($card));

$public = davidson_public_card($card);
check('the public card drops the address', !array_key_exists('email', $public));
check('the public card drops consent', !array_key_exists('consent_marketing', $public));
check('the public card keeps the name', ($public['name'] ?? '') === 'Test Person');

echo "\nWHAT THE BOARD SHOWS\n";

$found = davidson_find_cards(['group' => 'film']);
check('the card is on the board', in_array($user_id, array_column($found, 'id'), true));

$other = davidson_find_cards(['group' => 'climate']);
check('another discipline does not find it', !in_array($user_id, array_column($other, 'id'), true));

davidson_save_card($user_id, ['published' => 0]);
$found = davidson_find_cards(['group' => 'film']);
check('a held card leaves the board', !in_array($user_id, array_column($found, 'id'), true));
davidson_save_card($user_id, ['published' => 1]);

davidson_save_card($user_id, ['moderation' => 'held']);
$found = davidson_find_cards(['group' => 'film']);
check('a moderated card leaves the board', !in_array($user_id, array_column($found, 'id'), true));
davidson_save_card($user_id, ['moderation' => 'ok']);

update_user_meta($user_id, davidson_meta_key('cycle'), (string) (davidson_current_cycle() - 1));
$found = davidson_find_cards(['group' => 'film']);
check('last year\'s card leaves the board', !in_array($user_id, array_column($found, 'id'), true));
update_user_meta($user_id, davidson_meta_key('cycle'), (string) davidson_current_cycle());

echo "\nSIGNING IN\n";

$GLOBALS['davidson_sent'] = [];
check('a link is sent to a member', davidson_send_login_link($email));
check('one mail went out', count($GLOBALS['davidson_sent']) === 1);

$body = (string) ($GLOBALS['davidson_sent'][0]['message'] ?? '');
preg_match('/davidson_token=([A-Za-z0-9]+)/', $body, $m);
$token = $m[1] ?? '';
check('the mail carries a token', $token !== '');

check('the token signs the member in', davidson_redeem_login_token($token) === $user_id);
check('the same token is spent', davidson_redeem_login_token($token) === 0);
check('a made-up token is refused', davidson_redeem_login_token('not-a-real-token') === 0);

$GLOBALS['davidson_sent'] = [];
check('an unknown address sends nothing', !davidson_send_login_link('nobody-' . wp_generate_password(8, false) . '@example.com'));
check('and really sends nothing', $GLOBALS['davidson_sent'] === []);

// The stored value must not be the token: a database read should not hand
// anyone a working link.
davidson_send_login_link($email);
$body = (string) (end($GLOBALS['davidson_sent'])['message'] ?? '');
preg_match('/davidson_token=([A-Za-z0-9]+)/', $body, $m);
$fresh = $m[1] ?? '';
check('the token is stored hashed', get_transient(DAVIDSON_LOGIN_PREFIX . $fresh) === false && get_transient(DAVIDSON_LOGIN_PREFIX . hash('sha256', $fresh)) !== false);
davidson_redeem_login_token($fresh);

$blocked = 0;
for ($i = 0; $i < DAVIDSON_LOGIN_RATE + 3; $i++) {
    if (!davidson_send_login_link($email)) {
        $blocked++;
    }
}
check('the rate limit bites', $blocked > 0, "blocked $blocked");

echo "\nTEAMS\n";

wp_set_current_user($user_id);
$team_id = wp_insert_post([
    'post_type'   => 'team',
    'post_title'  => 'A test team',
    'post_status' => 'publish',
    'post_author' => $user_id,
]);
check('a team is created', $team_id > 0);
$team_id = (int) $team_id;

$GLOBALS['davidson_sent'] = [];
$invitee = 'invitee-' . wp_generate_password(6, false) . '@example.com';
check('a member is invited', davidson_invite_member($team_id, 'Invited Person', $invitee, 'Sound', 'comms'));
check('the invitation was emailed', count($GLOBALS['davidson_sent']) === 1);
check('the same address is not invited twice', !davidson_invite_member($team_id, 'Invited Person', $invitee));

check('an unconfirmed member is not shown', davidson_public_members($team_id) === []);

$body = (string) ($GLOBALS['davidson_sent'][0]['message'] ?? '');
preg_match('/davidson_claim=([A-Za-z0-9]+)/', $body, $m);
$claim = $m[1] ?? '';
check('the invitation carries a token', $claim !== '');

$members = davidson_team_members($team_id);
check('the invitation token is stored hashed', ($members[0]['token'] ?? '') === hash('sha256', $claim));

check('the invitation is accepted', davidson_claim_membership($team_id, $claim, true, $user_id));
check('a confirmed member is shown', count(davidson_public_members($team_id)) === 1);

$members = davidson_team_members($team_id);
check('the address is dropped once confirmed', !isset($members[0]['email']));
check('the token is dropped once confirmed', !isset($members[0]['token']));
check('the spent token does not work again', !davidson_claim_membership($team_id, $claim, true, $user_id));

$GLOBALS['davidson_sent'] = [];
$decliner = 'decline-' . wp_generate_password(6, false) . '@example.com';
davidson_invite_member($team_id, 'Declining Person', $decliner);
$body = (string) ($GLOBALS['davidson_sent'][0]['message'] ?? '');
preg_match('/davidson_claim=([A-Za-z0-9]+)/', $body, $m);
check('an invitation is declined', davidson_claim_membership($team_id, $m[1] ?? '', false));
$names = array_column(davidson_team_members($team_id), 'name');
check('declining leaves no trace', !in_array('Declining Person', $names, true));

$over = 0;
for ($i = 0; $i < DAVIDSON_LIMITS['members'] + 4; $i++) {
    if (!davidson_invite_member($team_id, "Person $i", "bulk-$i-" . wp_generate_password(4, false) . '@example.com')) {
        $over++;
    }
}
check('a team stops at twelve', count(davidson_team_members($team_id)) === DAVIDSON_LIMITS['members'], (string) count(davidson_team_members($team_id)));

echo "\nTHE LOG\n";

davidson_log('test_event', $user_id, 'detail here');
$rows = davidson_log_for($user_id);
check('an event is recorded', count($rows) > 0);
check('the newest is first', ($rows[0]['event'] ?? '') === 'test_event');

echo "\nDATA PROTECTION\n";

$export = davidson_privacy_exporter($email);
check('the export runs', !empty($export['data']));
$values = [];
foreach ($export['data'] as $group) {
    foreach ($group['data'] as $item) {
        $values[] = $item['value'];
    }
}
check('the export carries the card', in_array('Documentary director', $values, true));
check('the export carries the address', in_array($email, $values, true));
check('the export carries the log', count($export['data']) > 1);

$erase = davidson_privacy_eraser($email);
check('the erase runs', $erase['items_removed'] === true);
check('the account is gone', get_user_by('email', $email) === false);
check('the card is gone', davidson_get_card($user_id) === null);

global $wpdb;
$orphaned = (int) $wpdb->get_var($wpdb->prepare(
    'SELECT COUNT(*) FROM ' . davidson_log_table() . ' WHERE subject_id = %d',
    $user_id
));
check('the log no longer names the person', $orphaned === 0, "rows $orphaned");

$team = get_post($team_id);
check('a team whose lead was erased survives', $team !== null, 'the post was deleted with the user');
check('and is unpublished', $team && $team->post_status === 'draft', $team->post_status ?? 'gone');
check('and no longer points at the lead', $team && (int) $team->post_author === 0, (string) ($team->post_author ?? '?'));

$names = array_column(davidson_team_members($team_id), 'user_id');
check('the erased person is off the team', !in_array($user_id, array_map('intval', $names), true));

wp_delete_post($team_id, true);

printf("\n%d passed, %d failed\n", $pass, $fail);
exit($fail === 0 ? 0 : 1);
