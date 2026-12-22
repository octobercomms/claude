<?php
/**
 * What the forms do.
 *
 * One router, on template_redirect, before anything is sent. Every action
 * checks its nonce, then what the member is allowed to do, then the values,
 * in that order, and answers with a redirect.
 *
 * A nonce is not the rate limit and the rate limit is not the nonce: the
 * first stops another site posting the form on a member's behalf, the second
 * stops this site's own form being posted a thousand times.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

function davidson_handle_posts(): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || empty($_POST['davidson_action'])) {
        return;
    }

    $action = sanitize_key(wp_unslash((string) $_POST['davidson_action']));
    $nonce = isset($_POST['_wpnonce']) ? sanitize_text_field(wp_unslash((string) $_POST['_wpnonce'])) : '';

    if (!wp_verify_nonce($nonce, 'davidson_' . $action)) {
        // An expired nonce is the common case, not an attack: a member left
        // the form open. Say so rather than failing silently.
        wp_safe_redirect(davidson_flash(
            wp_get_referer() ?: davidson_board_url(),
            ['message' => 'That form had been open too long. Please try again.', 'kind' => 'error']
        ));
        exit;
    }

    $handler = 'davidson_do_' . $action;
    if (function_exists($handler)) {
        $handler();
    }
}
add_action('template_redirect', 'davidson_handle_posts', 2);

/** Ask for a sign-in link. */
function davidson_do_signin(): void
{
    $url = davidson_board_url('signin');
    $email = (string) davidson_posted('email');

    if (!davidson_turnstile_ok()) {
        wp_safe_redirect(davidson_flash($url, [
            'message' => 'That did not pass the spam check. Please try again.',
            'kind'    => 'error',
            'input'   => ['email' => $email],
        ]));
        exit;
    }

    davidson_send_login_link($email);

    // The same answer whether or not the address has an account, so the form
    // cannot be used to find out who is on the board.
    wp_safe_redirect(davidson_flash($url, [
        'message' => 'If that address has an account, a sign-in link is on its way. '
                   . 'It works once and expires in 20 minutes.',
        'kind'    => 'ok',
    ]));
    exit;
}

/** Join the board. */
function davidson_do_signup(): void
{
    $url = davidson_board_url('signup');
    $input = [
        'name'             => (string) davidson_posted('name'),
        'email'            => (string) davidson_posted('email'),
        'discipline_group' => (string) davidson_posted('discipline_group'),
        'role'             => (string) davidson_posted('role'),
        'region'           => (string) davidson_posted('region'),
        'hours'            => (string) davidson_posted('hours'),
        'bio'              => (string) davidson_posted('bio'),
        'tags'             => davidson_posted_tags(),
        'links'            => davidson_posted_links(),
    ];

    $fail = static function (string $message, array $errors = []) use ($url, $input): void {
        wp_safe_redirect(davidson_flash($url, [
            'message' => $message,
            'kind'    => 'error',
            'errors'  => $errors,
            'input'   => $input,
        ]));
        exit;
    };

    if (!get_option('davidson_signups_open', false)) {
        $fail('Sign-ups are closed at the moment.');
    }
    if (!davidson_turnstile_ok()) {
        $fail('That did not pass the spam check. Please try again.');
    }
    if (!davidson_action_rate_ok('signup', 5)) {
        $fail('Too many sign-ups from this connection. Please try again later.');
    }
    if (empty($_POST['consent_terms'])) {
        $fail('Please confirm you have read how your information is used.',
            ['consent_terms' => 'This has to be ticked to join.']);
    }

    $email = davidson_email_key($input['email']);
    if ($email === '') {
        $fail('That email address does not look right.', ['email' => 'Check this address.']);
    }

    $checked = davidson_card_fields($input);
    if (!$checked['ok']) {
        $fail('Some of that needs another look.', $checked['errors']);
    }

    if (get_user_by('email', $email)) {
        // An account exists. Sending a sign-in link is the right answer and
        // it is also the safe one: the page says the same thing either way,
        // so it does not confirm the address is registered.
        davidson_send_login_link($email);
        wp_safe_redirect(davidson_flash(davidson_board_url('signin'), [
            'message' => 'Check your email. If you already have an account, there is a '
                       . 'sign-in link waiting; otherwise there is a link to finish joining.',
            'kind'    => 'ok',
        ]));
        exit;
    }

    $user_id = wp_insert_user([
        'user_login'   => davidson_unique_login($email),
        'user_email'   => $email,
        'user_pass'    => wp_generate_password(32),
        'display_name' => $checked['value']['name'],
        'role'         => DAVIDSON_ROLE,
    ]);
    if (is_wp_error($user_id)) {
        $fail('That could not be saved. Please try again.');
    }
    $user_id = (int) $user_id;

    davidson_save_card($user_id, $checked['value']);
    update_user_meta($user_id, davidson_meta_key('cycle'), (string) davidson_current_cycle());
    update_user_meta($user_id, davidson_meta_key('consent_source'), davidson_consent_source());
    if (!empty($_POST['consent_marketing'])) {
        update_user_meta($user_id, davidson_meta_key('consent_marketing'), '1');
    }

    davidson_log('signup', $user_id);
    davidson_send_login_link($email);

    wp_safe_redirect(davidson_flash(davidson_board_url('signin'), [
        'message' => 'You are on the board. Check your email for a link to sign in '
                   . 'and finish your card.',
        'kind'    => 'ok',
    ]));
    exit;
}

/**
 * A login name that is not the address.
 *
 * WordPress shows user_login in a few places and some installs expose it in
 * author URLs, so it should not be someone's email. Derived from the name
 * part, with a suffix if taken.
 */
function davidson_unique_login(string $email): string
{
    $base = sanitize_user((string) strstr($email, '@', true), true);
    $base = $base !== '' ? strtolower($base) : 'member';
    $login = $base;
    $i = 2;
    while (username_exists($login)) {
        $login = $base . $i;
        $i++;
        if ($i > 200) {
            $login = $base . wp_generate_password(6, false);
            break;
        }
    }
    return $login;
}

/**
 * What the member was shown when they agreed.
 *
 * Recorded so the Foundation can show what the wording was at the time, which
 * is what the consent actually was. The notice's version is bumped whenever
 * its text changes.
 */
function davidson_consent_source(): string
{
    return sprintf(
        'board signup, notice v%s, %s',
        (string) get_option('davidson_notice_version', '1'),
        gmdate('Y-m-d')
    );
}

/** Save your own card. */
function davidson_do_save_card(): void
{
    $url = davidson_board_url('card');
    $user_id = get_current_user_id();

    if (!davidson_is_collaborator($user_id)) {
        wp_safe_redirect(davidson_flash(davidson_board_url('signin'), [
            'message' => 'Please sign in first.',
            'kind'    => 'error',
        ]));
        exit;
    }

    $input = [
        'name'             => (string) davidson_posted('name'),
        'discipline_group' => (string) davidson_posted('discipline_group'),
        'role'             => (string) davidson_posted('role'),
        'region'           => (string) davidson_posted('region'),
        'hours'            => (string) davidson_posted('hours'),
        'bio'              => (string) davidson_posted('bio'),
        'tags'             => davidson_posted_tags(),
        'links'            => davidson_posted_links(),
        'published'        => !empty($_POST['published']),
    ];

    $checked = davidson_card_fields($input);
    if (!$checked['ok']) {
        wp_safe_redirect(davidson_flash($url, [
            'message' => 'Some of that needs another look.',
            'kind'    => 'error',
            'errors'  => $checked['errors'],
            'input'   => $input,
        ]));
        exit;
    }

    davidson_save_card($user_id, $checked['value']);

    // Saving is also confirming the card is current, which is what keeps it
    // out of the dormant sweep.
    //
    // It moves the card into the open cycle too. Confirming is the act of
    // saying "list me this year", and without this a member carried over from
    // last cycle could sign in, save, be told it worked, and still not appear:
    // davidson_card_is_visible tests the cycle, and nothing else was moving
    // it. They would have done everything asked and stayed invisible.
    update_user_meta($user_id, davidson_meta_key('confirmed_at'), gmdate('c'));
    update_user_meta($user_id, davidson_meta_key('dormant_cycles'), '0');
    update_user_meta($user_id, davidson_meta_key('cycle'), (string) davidson_current_cycle());

    $status = (string) davidson_posted('status');
    if (in_array($status, ['available', 'team', 'dormant'], true)) {
        update_user_meta($user_id, davidson_meta_key('status'), $status);
    }

    update_user_meta(
        $user_id,
        davidson_meta_key('consent_marketing'),
        !empty($_POST['consent_marketing']) ? '1' : '0'
    );

    davidson_log('card_saved', $user_id);

    wp_safe_redirect(davidson_flash($url, ['message' => 'Saved.', 'kind' => 'ok']));
    exit;
}

/**
 * Introduce yourself to someone.
 *
 * Relayed, so the sender never learns the recipient's address and the
 * recipient is not exposed by being on the board. The sender's own address
 * goes in Reply-To, which is the whole point of the introduction: the
 * recipient can answer if they want to, and nothing happens if they do not.
 */
function davidson_do_intro(): void
{
    $to_id = (int) davidson_posted('to', 0);
    $url = $to_id ? davidson_board_url() : davidson_board_url();
    $from_id = get_current_user_id();

    // What was typed comes back with the error. An introduction is a few
    // sentences someone has thought about, and losing it to a failed send
    // means they write it again or give up.
    $typed = davidson_clean_multiline((string) davidson_posted('message'), DAVIDSON_LIMITS['message']);

    $fail = static function (string $message) use ($url, $to_id, $typed): void {
        wp_safe_redirect(davidson_flash($url, [
            'message' => $message,
            'kind'    => 'error',
            'input'   => ['intro_to' => $to_id, 'intro_message' => $typed],
        ]));
        exit;
    };

    if (!davidson_is_collaborator($from_id)) {
        $fail('Please sign in before sending an introduction.');
    }
    if (!davidson_action_rate_ok('intro_' . $from_id, 20)) {
        $fail('That is a lot of introductions in one hour. Please try again later.');
    }

    $to = davidson_get_card($to_id);
    if (!$to || !davidson_card_is_visible($to)) {
        $fail('That person is not on the board.');
    }
    if ($to_id === $from_id) {
        $fail('That is your own card.');
    }

    $message = $typed;
    if (mb_strlen($message) < 20) {
        $fail('Please write a little more about why you are getting in touch.');
    }

    $from = davidson_get_card($from_id);

    // Reply-To is added for this send only, and added before it: the filter
    // has to be in place when wp_mail runs, not after. The recipient can
    // answer the sender directly without the board standing in the middle,
    // and the sender still never sees the recipient's address.
    $reply_to = static function (array $atts) use ($from): array {
        $atts['headers'] = array_merge((array) ($atts['headers'] ?? []), ['Reply-To: ' . $from['email']]);
        return $atts;
    };
    add_filter('wp_mail', $reply_to);

    $sent = davidson_mail(
        $to['email'],
        'An introduction from ' . $from['name'],
        sprintf(
            "Hello %s,\n\n"
            . "%s saw your card on the collaborators board and sent this:\n\n"
            . "%s\n\n"
            . "---\n"
            . "%s%s\n"
            . "Reply to this email to answer them directly. If you would rather not, "
            . "do nothing: they have not been given your address.\n",
            $to['name'],
            $from['name'],
            $message,
            $from['role'] !== '' ? $from['role'] . ', ' : '',
            $from['region']
        )
    );

    remove_filter('wp_mail', $reply_to);

    if (!$sent) {
        $fail('That could not be sent. Please try again.');
    }

    davidson_log('intro_sent', $to_id);

    wp_safe_redirect(davidson_flash($url, [
        'message' => 'Sent. They have your address in the reply line and can answer if they want to.',
        'kind'    => 'ok',
    ]));
    exit;
}

/** Report a card. */
function davidson_do_report(): void
{
    $url = davidson_board_url();
    $about = (int) davidson_posted('about', 0);
    $reason = davidson_clean_multiline((string) davidson_posted('reason'), 600);

    // What was typed, carried back on any failure below. A report is written
    // by someone who has usually had a bad experience and may not write it
    // twice.
    $typed = ['report_about' => $about, 'report_reason' => $reason];

    if (!davidson_action_rate_ok('report', 10)) {
        wp_safe_redirect(davidson_flash($url, [
            'message' => 'Too many reports from this connection. Please try again later.',
            'kind'    => 'error',
            'input'   => $typed,
        ]));
        exit;
    }

    // The form shows the spam check to anyone not signed in, so the handler
    // has to make it, or the field is decoration.
    if (!davidson_is_collaborator() && !davidson_turnstile_ok()) {
        wp_safe_redirect(davidson_flash($url, [
            'message' => 'That did not go through. Please try again.',
            'kind'    => 'error',
            'input'   => $typed,
        ]));
        exit;
    }

    // Saying nothing is not a report. This reveals nothing about whether the
    // card exists, so it can be answered plainly rather than with the same
    // reply as everything else.
    if ($reason === '') {
        wp_safe_redirect(davidson_flash($url, [
            'message' => 'Tell us what is wrong with the card.',
            'kind'    => 'error',
            'errors'  => ['reason' => 'Tell us what is wrong with the card.'],
            'input'   => $typed,
        ]));
        exit;
    }

    $card = davidson_get_card($about);
    if ($card && $reason !== '') {
        // Stored, not only emailed. A report that exists in one inbox can be
        // deleted by whoever opens it, and the link used to go to WordPress's
        // user editor, which shows neither the card nor what was said.
        davidson_add_report($about, $reason, get_current_user_id() ?: null);
        davidson_log('reported', $about);
        davidson_alert(
            'A card has been reported',
            sprintf(
                "A card on the collaborators board has been reported.\n\n"
                . "Card: %s\nReview it: %s\n\nWhat was said:\n\n%s\n",
                $card['name'],
                admin_url('admin.php?page=' . DAVIDSON_MENU),
                $reason
            )
        );
    }

    // The same answer either way, so reporting cannot be used to check
    // whether a card exists.
    wp_safe_redirect(davidson_flash($url, [
        'message' => 'Thank you. Someone will look at this.',
        'kind'    => 'ok',
    ]));
    exit;
}

/** Sign out. */
function davidson_do_signout(): void
{
    wp_logout();
    wp_safe_redirect(davidson_flash(davidson_board_url(), [
        'message' => 'Signed out.',
        'kind'    => 'ok',
    ]));
    exit;
}

/* ---------------------------------------------------------------- teams -- */

/** Start a team. */
function davidson_do_create_team(): void
{
    $url = davidson_board_url('teams');
    $user_id = get_current_user_id();

    $input = [
        'name'      => (string) davidson_posted('name'),
        'arch_name' => (string) davidson_posted('arch_name'),
        'arch_reg'  => (string) davidson_posted('arch_reg'),
        'angle'     => (string) davidson_posted('angle'),
        'join_by'   => (string) davidson_posted('join_by'),
        'open_roles' => davidson_posted_open_roles(),
    ];

    $fail = static function (string $message, array $errors = []) use ($url, $input): void {
        wp_safe_redirect(davidson_flash($url, [
            'message' => $message,
            'kind'    => 'error',
            'errors'  => $errors,
            'input'   => $input,
        ]));
        exit;
    };

    if (!davidson_is_collaborator($user_id)) {
        $fail('Please sign in before starting a team.');
    }
    if (davidson_teams_led($user_id) >= DAVIDSON_MAX_TEAMS) {
        $fail(sprintf('You already lead %d teams this year, which is the limit.', DAVIDSON_MAX_TEAMS));
    }

    $checked = davidson_team_fields($input);
    if (!$checked['ok']) {
        $fail('Some of that needs another look.', $checked['errors']);
    }

    $team_id = wp_insert_post([
        'post_type'   => 'team',
        'post_status' => 'publish',
        'post_title'  => $checked['value']['name'],
        'post_author' => $user_id,
    ]);
    if (is_wp_error($team_id)) {
        $fail('That could not be saved. Please try again.');
    }
    $team_id = (int) $team_id;

    davidson_save_team($team_id, $checked['value']);
    update_post_meta($team_id, 'davidson_cycle', (string) davidson_current_cycle());
    update_post_meta($team_id, 'davidson_status', 'forming');

    // Leading a team is being in one, so the lead's own card says so without
    // them having to set it twice.
    update_user_meta($user_id, davidson_meta_key('status'), 'team');

    davidson_log('team_created', $user_id, 'team ' . $team_id);

    wp_safe_redirect(davidson_flash(davidson_team_url($team_id), [
        'message' => 'Your team is up. Add the people who are in it.',
        'kind'    => 'ok',
    ]));
    exit;
}

/** Change a team you lead. */
function davidson_do_save_team(): void
{
    $team_id = (int) davidson_posted('team', 0);
    $url = davidson_team_url($team_id);

    $fail = static function (string $message, array $errors = []) use ($url): void {
        wp_safe_redirect(davidson_flash($url, ['message' => $message, 'kind' => 'error', 'errors' => $errors]));
        exit;
    };

    if (!davidson_can_edit_team($team_id)) {
        $fail('That is not your team.');
    }

    $checked = davidson_team_fields([
        'name'       => (string) davidson_posted('name'),
        'arch_name'  => (string) davidson_posted('arch_name'),
        'arch_reg'   => (string) davidson_posted('arch_reg'),
        'angle'      => (string) davidson_posted('angle'),
        'join_by'    => (string) davidson_posted('join_by'),
        'status'     => (string) davidson_posted('status'),
        'open_roles' => davidson_posted_open_roles(),
    ]);
    if (!$checked['ok']) {
        $fail('Some of that needs another look.', $checked['errors']);
    }

    davidson_save_team($team_id, $checked['value']);
    davidson_log('team_saved', get_current_user_id(), 'team ' . $team_id);

    wp_safe_redirect(davidson_flash($url, ['message' => 'Saved.', 'kind' => 'ok']));
    exit;
}

/** Ask someone to join. */
function davidson_do_invite(): void
{
    $team_id = (int) davidson_posted('team', 0);
    $url = davidson_team_url($team_id);

    $fail = static function (string $message) use ($url): void {
        wp_safe_redirect(davidson_flash($url, ['message' => $message, 'kind' => 'error']));
        exit;
    };

    if (!davidson_can_edit_team($team_id)) {
        $fail('That is not your team.');
    }
    if (!davidson_action_rate_ok('invite_' . get_current_user_id(), 30)) {
        $fail('That is a lot of invitations in one hour. Please try again later.');
    }

    $name = (string) davidson_posted('member_name');
    $email = (string) davidson_posted('member_email');

    if (davidson_email_key($email) === '') {
        $fail('That email address does not look right.');
    }

    $sent = davidson_invite_member(
        $team_id,
        $name,
        $email,
        (string) davidson_posted('member_role'),
        (string) davidson_posted('member_group')
    );

    if (!$sent) {
        $fail('That could not be sent. They may already be on the team, or it may be full.');
    }

    wp_safe_redirect(davidson_flash($url, [
        'message' => 'Asked. Their name shows on the team once they confirm, and not before.',
        'kind'    => 'ok',
    ]));
    exit;
}

/** Take someone off a team you lead. */
function davidson_do_remove_member(): void
{
    $team_id = (int) davidson_posted('team', 0);
    $index = (int) davidson_posted('member', -1);
    $url = davidson_team_url($team_id);

    if (!davidson_can_edit_team($team_id)) {
        wp_safe_redirect(davidson_flash($url, ['message' => 'That is not your team.', 'kind' => 'error']));
        exit;
    }

    $members = davidson_team_members($team_id);
    if (!isset($members[$index])) {
        wp_safe_redirect(davidson_flash($url, ['message' => 'That person is not on the team.', 'kind' => 'error']));
        exit;
    }

    unset($members[$index]);
    davidson_set_team_members($team_id, $members);
    davidson_log('member_removed', null, 'team ' . $team_id);

    wp_safe_redirect(davidson_flash($url, ['message' => 'Removed.', 'kind' => 'ok']));
    exit;
}

/** Accept or decline an invitation. */
function davidson_do_claim(): void
{
    $token = (string) davidson_posted('token');
    $accept = davidson_posted('answer') === 'yes';

    $found = davidson_find_invitation($token);
    if (!$found) {
        wp_safe_redirect(davidson_flash(davidson_board_url('teams'), [
            'message' => 'That link is no longer good. It may have been used already.',
            'kind'    => 'error',
        ]));
        exit;
    }

    // Signed in, the membership is tied to the account; not signed in, the
    // name stands on its own. Someone named in a team should not have to join
    // the board to say whether they are in it.
    $user_id = davidson_is_collaborator() ? get_current_user_id() : 0;

    davidson_claim_membership($found['team_id'], $token, $accept, $user_id);

    if ($accept && $user_id) {
        update_user_meta($user_id, davidson_meta_key('status'), 'team');
    }

    wp_safe_redirect(davidson_flash(
        $accept ? davidson_team_url($found['team_id']) : davidson_board_url(),
        $accept
            ? ['message' => 'Confirmed. You are shown on the team.', 'kind' => 'ok']
            : ['message' => 'Done. Your name has been taken off that team.', 'kind' => 'ok']
    ));
    exit;
}

/** The posted open-role rows. */
function davidson_posted_open_roles(): array
{
    $groups = (array) davidson_posted('role_group', []);
    $labels = (array) davidson_posted('role_label', []);
    $out = [];
    foreach ($groups as $i => $group) {
        if ((string) $group === '') {
            continue;
        }
        $out[] = ['group' => (string) $group, 'label' => (string) ($labels[$i] ?? '')];
    }
    return $out;
}
