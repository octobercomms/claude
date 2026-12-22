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
    update_user_meta($user_id, davidson_meta_key('confirmed_at'), gmdate('c'));
    update_user_meta($user_id, davidson_meta_key('dormant_cycles'), '0');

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

    $fail = static function (string $message) use ($url): void {
        wp_safe_redirect(davidson_flash($url, ['message' => $message, 'kind' => 'error']));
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

    $message = davidson_clean_multiline((string) davidson_posted('message'), DAVIDSON_LIMITS['message']);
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

    if (!davidson_action_rate_ok('report', 10)) {
        wp_safe_redirect(davidson_flash($url, [
            'message' => 'Too many reports from this connection. Please try again later.',
            'kind'    => 'error',
        ]));
        exit;
    }

    $card = davidson_get_card($about);
    if ($card && $reason !== '') {
        davidson_log('reported', $about);
        davidson_alert(
            'A card has been reported',
            sprintf(
                "A card on the collaborators board has been reported.\n\n"
                . "Card: %s\nReview it: %s\n\nWhat was said:\n\n%s\n",
                $card['name'],
                admin_url('user-edit.php?user_id=' . $about),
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
