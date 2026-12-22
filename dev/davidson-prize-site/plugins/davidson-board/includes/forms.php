<?php
/**
 * Form handling.
 *
 * Every form posts to its own page and is answered with a redirect, so a
 * refresh never sends it twice and a token never stays in the address bar.
 * What the member should see next is held for one read.
 *
 * The result is carried in a transient named by a random id in the redirect
 * URL, rather than in the URL itself. A validation error can quote what was
 * typed, and what was typed is the member's own writing: it does not belong
 * in a URL, which is logged by the server, kept in history, and handed to the
 * next site in a Referer.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

const DAVIDSON_FLASH_TTL = 5 * MINUTE_IN_SECONDS;

/** Hold a result for the redirect that follows, and give back the target. */
function davidson_flash(string $url, array $data): string
{
    $id = wp_generate_password(16, false);
    set_transient('davidson_flash_' . $id, $data, DAVIDSON_FLASH_TTL);
    return add_query_arg('davidson_r', $id, $url);
}

/** Read this request's result, once. */
function davidson_read_flash(): array
{
    static $read = null;
    if ($read !== null) {
        return $read;
    }
    $read = [];

    if (!empty($_GET['davidson_r'])) {
        $id = sanitize_key(wp_unslash((string) $_GET['davidson_r']));
        $key = 'davidson_flash_' . $id;
        $data = get_transient($key);
        if (is_array($data)) {
            delete_transient($key);
            $read = $data;
        }
    }
    return $read;
}

/** The value a field should show: what was typed, else what is stored. */
function davidson_field_value(string $field, $fallback = '')
{
    $flash = davidson_read_flash();
    if (isset($flash['input'][$field])) {
        return $flash['input'][$field];
    }
    return $fallback;
}

/**
 * Whether the last action came back with something for a form to show.
 *
 * A form folded inside a <details> has to reopen when it is answered, or the
 * member sees it collapse with their error hidden inside it. Asking about one
 * named field is not enough: the error is as likely to be on any other.
 */
function davidson_has_flash_form(): bool
{
    $flash = davidson_read_flash();
    return !empty($flash['errors']) || !empty($flash['input']);
}

function davidson_field_error(string $field): string
{
    $flash = davidson_read_flash();
    return (string) ($flash['errors'][$field] ?? '');
}

/**
 * Check a Cloudflare Turnstile response.
 *
 * Returns true when there is no secret configured, so the board works before
 * the keys exist rather than refusing every form. That is deliberate: a
 * missing key should not be able to lock the Foundation out of its own
 * sign-up page, and the admin page says plainly when it is not on.
 */
function davidson_turnstile_ok(): bool
{
    $secret = (string) get_option('davidson_turnstile_secret', '');
    if ($secret === '') {
        return true;
    }

    $token = isset($_POST['cf-turnstile-response'])
        ? sanitize_text_field(wp_unslash((string) $_POST['cf-turnstile-response']))
        : '';
    if ($token === '') {
        return false;
    }

    $response = wp_remote_post('https://challenges.cloudflare.com/turnstile/v0/siteverify', [
        'timeout' => 10,
        'body'    => [
            'secret'   => $secret,
            'response' => $token,
            'remoteip' => davidson_client_ip(),
        ],
    ]);
    if (is_wp_error($response)) {
        // The check could not be made. Refusing here would take the board
        // down whenever Cloudflare is unreachable, so the form is allowed and
        // the failure is logged for whoever reads the log.
        davidson_log('turnstile_unreachable');
        return true;
    }

    $body = json_decode((string) wp_remote_retrieve_body($response), true);
    return !empty($body['success']);
}

function davidson_turnstile_field(): string
{
    $site_key = (string) get_option('davidson_turnstile_site_key', '');
    if ($site_key === '') {
        return '';
    }
    return sprintf(
        '<div class="cf-turnstile" data-sitekey="%s"></div>',
        esc_attr($site_key)
    );
}

add_action('wp_enqueue_scripts', static function (): void {
    if (get_option('davidson_turnstile_site_key', '') === '') {
        return;
    }
    wp_enqueue_script(
        'turnstile',
        'https://challenges.cloudflare.com/turnstile/v0/api.js',
        [],
        null,
        ['strategy' => 'defer', 'in_footer' => false]
    );
});

/**
 * Hold the rate of a public action.
 *
 * Counted per IP. Unlike the sign-in limit there is no address to key on, so
 * this is the only handle there is, and it is why Turnstile matters more on
 * these forms than on that one.
 */
function davidson_action_rate_ok(string $action, int $per_hour = 10): bool
{
    $key = 'davidson_act_' . hash('sha256', $action . '|' . davidson_client_ip());
    $count = (int) get_transient($key);
    if ($count >= $per_hour) {
        return false;
    }
    set_transient($key, $count + 1, HOUR_IN_SECONDS);
    return true;
}

/** The posted value of a field, unslashed and no further. */
function davidson_posted(string $field, $default = '')
{
    if (!isset($_POST[$field])) {
        return $default;
    }
    $value = wp_unslash($_POST[$field]);
    return is_string($value) || is_array($value) ? $value : $default;
}

/** A posted list of {label,url} pairs, from the repeating link fields. */
function davidson_posted_links(): array
{
    $labels = (array) davidson_posted('link_label', []);
    $urls = (array) davidson_posted('link_url', []);
    $out = [];
    foreach ($urls as $i => $url) {
        $out[] = ['label' => (string) ($labels[$i] ?? ''), 'url' => (string) $url];
    }
    return $out;
}

/** A posted comma-separated tag list. */
function davidson_posted_tags(): array
{
    $raw = (string) davidson_posted('tags', '');
    return array_filter(array_map('trim', explode(',', $raw)));
}
