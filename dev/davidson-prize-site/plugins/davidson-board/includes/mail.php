<?php
/**
 * Sending mail.
 *
 * wp_mail, with the board's own From, so a member sees the Prize rather than
 * wordpress@the-host. The Cloudflare board needed an API key for this and
 * could not send a thing without one; here the host's mail works out of the
 * box and a provider is a setting rather than a precondition.
 *
 * Every send is checked and a failure is logged, because the board's whole
 * sign-in depends on mail arriving and a silent failure looks to a member
 * exactly like a link that never came.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

function davidson_mail_from(): string
{
    $from = (string) get_option('davidson_board_from_email', '');
    return is_email($from) ? $from : (string) get_option('admin_email');
}

function davidson_mail_from_name(): string
{
    $name = (string) get_option('davidson_board_from_name', '');
    return $name !== '' ? $name : 'The Davidson Prize';
}

function davidson_mail(string $to, string $subject, string $body): bool
{
    if (!is_email($to)) {
        return false;
    }

    $headers = [
        sprintf('From: %s <%s>', davidson_mail_from_name(), davidson_mail_from()),
        'Content-Type: text/plain; charset=UTF-8',
    ];

    $reply_to = (string) get_option('davidson_board_reply_to', '');
    if (is_email($reply_to)) {
        $headers[] = 'Reply-To: ' . $reply_to;
    }

    $sent = wp_mail($to, '[The Davidson Prize] ' . $subject, $body, $headers);
    if (!$sent) {
        // The address is not logged: a failed send is still a record of who
        // was written to, and the log is not where that belongs.
        davidson_log('mail_failed', null, davidson_clean($subject, 120));
    }
    return $sent;
}

/** Where the board's own alerts go: reports, and anything needing a decision. */
function davidson_alert(string $subject, string $body): bool
{
    $to = (string) get_option('davidson_board_alert_email', '');
    if (!is_email($to)) {
        $to = (string) get_option('admin_email');
    }
    return davidson_mail($to, $subject, $body);
}
