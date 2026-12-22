<?php
/**
 * Signing in without a password.
 *
 * The Cloudflare board keeps auth_tokens and sessions tables. The session half
 * is WordPress's already, so only the link half is written here: a one-time
 * token, emailed, redeemed for a normal WordPress session.
 *
 * What the token is, and why:
 *
 *   The token is 32 characters from wp_generate_password, and only its
 *   SHA-256 hash is stored. Anyone who reads the stored value cannot sign in
 *   with it, which matters because a transient is an ordinary options row and
 *   is in every database backup.
 *
 *   It is deleted as it is redeemed, before the session is set, so a link
 *   forwarded or left in a mailbox works once.
 *
 *   It lasts twenty minutes.
 *
 * Nothing here says whether an address has an account. A request for a link
 * answers the same way either way, so the form cannot be used to ask which of
 * a list of people are members of the board.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

const DAVIDSON_LOGIN_TTL = 20 * MINUTE_IN_SECONDS;
const DAVIDSON_LOGIN_PREFIX = 'davidson_login_';

/** Requests allowed per address, and per address and IP pair, per hour. */
const DAVIDSON_LOGIN_RATE = 5;

/**
 * Issue a sign-in link for an address.
 *
 * Returns true when a link was sent. The caller tells the visitor the same
 * thing whatever comes back.
 */
function davidson_send_login_link(string $email, string $redirect = ''): bool
{
    $email = davidson_email_key($email);
    if ($email === '' || !davidson_login_rate_ok($email)) {
        return false;
    }

    $user = get_user_by('email', $email);
    if (!$user || !davidson_is_collaborator((int) $user->ID)) {
        return false;
    }

    $token = wp_generate_password(32, false);
    set_transient(
        DAVIDSON_LOGIN_PREFIX . hash('sha256', $token),
        ['user' => (int) $user->ID, 'redirect' => esc_url_raw($redirect)],
        DAVIDSON_LOGIN_TTL
    );

    $link = add_query_arg('davidson_token', rawurlencode($token), davidson_board_url('card'));

    return davidson_mail(
        $user->user_email,
        'Your sign-in link',
        "Hello,\n\n"
        . "Here is your link to sign in to the Davidson Prize collaborators board:\n\n"
        . $link . "\n\n"
        . "It works once and expires in 20 minutes.\n\n"
        . "If you did not ask for it, nothing has happened to your account and "
        . "you can ignore this message.\n"
    );
}

/**
 * Redeem a token.
 *
 * Returns the user ID, or 0. The token is spent whether or not the account it
 * names still exists, so a link cannot be tried twice.
 */
function davidson_redeem_login_token(string $token): int
{
    $token = davidson_clean($token, 128);
    if ($token === '') {
        return 0;
    }

    $key = DAVIDSON_LOGIN_PREFIX . hash('sha256', $token);
    $stored = get_transient($key);
    delete_transient($key);

    if (!is_array($stored) || empty($stored['user'])) {
        return 0;
    }

    $user_id = (int) $stored['user'];
    if (!get_userdata($user_id) || !davidson_is_collaborator($user_id)) {
        return 0;
    }

    wp_set_current_user($user_id);
    // Not remembered: the session lasts the browser session unless the member
    // asks otherwise, because these cards carry other people's contact routes.
    wp_set_auth_cookie($user_id, false);

    davidson_log('login', $user_id);
    return $user_id;
}

/**
 * Hold the rate of link requests.
 *
 * Counted per address and per address and IP pair. The address alone stops
 * one mailbox being flooded from many machines; the pair stops one machine
 * walking a list of addresses.
 */
function davidson_login_rate_ok(string $email): bool
{
    $keys = [
        'davidson_rate_' . hash('sha256', $email),
        'davidson_rate_' . hash('sha256', $email . '|' . davidson_client_ip()),
    ];
    foreach ($keys as $key) {
        $count = (int) get_transient($key);
        if ($count >= DAVIDSON_LOGIN_RATE) {
            return false;
        }
        set_transient($key, $count + 1, HOUR_IN_SECONDS);
    }
    return true;
}

/**
 * The caller's address, for rate limiting only.
 *
 * Cloudflare's header first because the site sits behind it, then the proxy
 * chain's first hop, then the connection. Never trusted for anything that
 * grants access: all of these can be set by whoever is calling.
 */
function davidson_client_ip(): string
{
    foreach (['HTTP_CF_CONNECTING_IP', 'HTTP_X_FORWARDED_FOR', 'REMOTE_ADDR'] as $header) {
        if (empty($_SERVER[$header])) {
            continue;
        }
        $value = explode(',', (string) $_SERVER[$header])[0];
        $value = filter_var(trim($value), FILTER_VALIDATE_IP);
        if ($value) {
            return $value;
        }
    }
    return '';
}

/** Take a token off the URL before the page renders, and sign the member in. */
function davidson_handle_login_token(): void
{
    if (empty($_GET['davidson_token'])) {
        return;
    }

    $token = sanitize_text_field(wp_unslash((string) $_GET['davidson_token']));
    $user_id = davidson_redeem_login_token($token);

    // Redirect either way, so the token never stays in the address bar, in
    // the browser's history, or in a Referer header sent to a linked site.
    $target = $user_id ? davidson_board_url('card') : add_query_arg('davidson_error', 'link', davidson_board_url('signin'));
    wp_safe_redirect($target);
    exit;
}
add_action('template_redirect', 'davidson_handle_login_token', 1);
