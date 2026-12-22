<?php
/**
 * Reports about a card.
 *
 * A report used to exist only in an email: the handler logged that one had
 * been made, sent the reason to the alert address, and kept nothing. Whoever
 * opened that email was the only person who could act on it, the text was
 * gone if it was deleted, and the link went to WordPress's user editor, which
 * shows none of the card and none of what was said.
 *
 * A table of its own rather than the event log, which is deliberately free of
 * free text: these rows hold a sentence somebody wrote about another person,
 * and that is the one kind of content the log is not for.
 *
 * Anyone can report, signed in or not, so reporter_id is often absent. That
 * is on purpose: someone who has been treated badly should not have to make
 * an account to say so.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

/**
 * What a report can be.
 *
 * open: nobody has looked at it yet.
 * held: looked at, and the card was taken off the board.
 * cleared: looked at, and there was nothing in it.
 */
const DAVIDSON_REPORT_STATES = ['open', 'held', 'cleared'];

/** How long a settled report is kept. */
const DAVIDSON_REPORT_KEEP_DAYS = 365;

function davidson_report_table(): string
{
    global $wpdb;
    return $wpdb->prefix . 'davidson_reports';
}

function davidson_create_report_table(): void
{
    global $wpdb;
    require_once ABSPATH . 'wp-admin/includes/upgrade.php';

    $table = davidson_report_table();
    $charset = $wpdb->get_charset_collate();

    dbDelta("CREATE TABLE $table (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        about_id bigint(20) unsigned NOT NULL,
        reporter_id bigint(20) unsigned DEFAULT NULL,
        reason text NOT NULL,
        state varchar(20) NOT NULL DEFAULT 'open',
        created_at datetime NOT NULL,
        resolved_at datetime DEFAULT NULL,
        resolved_by bigint(20) unsigned DEFAULT NULL,
        PRIMARY KEY  (id),
        KEY about_id (about_id),
        KEY state (state),
        KEY created_at (created_at)
    ) $charset;");
}

/** File a report. Returns its id, or 0 if it could not be stored. */
function davidson_add_report(int $about_id, string $reason, ?int $reporter_id = null): int
{
    global $wpdb;

    $reason = davidson_clean_multiline($reason, 600);
    if ($about_id <= 0 || $reason === '') {
        return 0;
    }

    $ok = $wpdb->insert(
        davidson_report_table(),
        [
            'about_id'    => $about_id,
            'reporter_id' => $reporter_id ?: null,
            'reason'      => $reason,
            'state'       => 'open',
            'created_at'  => current_time('mysql', true),
        ],
        ['%d', '%d', '%s', '%s', '%s']
    );

    return $ok ? (int) $wpdb->insert_id : 0;
}

/** Reports, newest first. state '' means every state. */
function davidson_find_reports(string $state = 'open', int $limit = 100): array
{
    global $wpdb;
    $table = davidson_report_table();

    if ($state !== '' && in_array($state, DAVIDSON_REPORT_STATES, true)) {
        return (array) $wpdb->get_results(
            $wpdb->prepare("SELECT * FROM $table WHERE state = %s ORDER BY id DESC LIMIT %d", $state, $limit),
            ARRAY_A
        );
    }

    return (array) $wpdb->get_results(
        $wpdb->prepare("SELECT * FROM $table ORDER BY id DESC LIMIT %d", $limit),
        ARRAY_A
    );
}

/** Every report about one person, newest first. */
function davidson_reports_about(int $about_id, string $state = ''): array
{
    global $wpdb;
    $table = davidson_report_table();

    if ($state !== '' && in_array($state, DAVIDSON_REPORT_STATES, true)) {
        return (array) $wpdb->get_results(
            $wpdb->prepare(
                "SELECT * FROM $table WHERE about_id = %d AND state = %s ORDER BY id DESC",
                $about_id,
                $state
            ),
            ARRAY_A
        );
    }

    return (array) $wpdb->get_results(
        $wpdb->prepare("SELECT * FROM $table WHERE about_id = %d ORDER BY id DESC", $about_id),
        ARRAY_A
    );
}

function davidson_open_report_count(): int
{
    global $wpdb;
    $table = davidson_report_table();
    return (int) $wpdb->get_var("SELECT COUNT(*) FROM $table WHERE state = 'open'");
}

/**
 * Settle every open report about one person at once.
 *
 * One decision, not one per report. A moderator reading three reports about
 * the same card is deciding about the card, and making them click three times
 * would only invite them to leave the third.
 */
function davidson_resolve_reports(int $about_id, string $state): int
{
    global $wpdb;

    if (!in_array($state, ['held', 'cleared'], true)) {
        return 0;
    }

    return (int) $wpdb->update(
        davidson_report_table(),
        [
            'state'       => $state,
            'resolved_at' => current_time('mysql', true),
            'resolved_by' => get_current_user_id() ?: null,
        ],
        ['about_id' => $about_id, 'state' => 'open'],
        ['%s', '%s', '%d'],
        ['%d', '%s']
    );
}

/** Drop every report about one person. Used when their account is erased. */
function davidson_delete_reports_about(int $about_id): void
{
    global $wpdb;
    $wpdb->delete(davidson_report_table(), ['about_id' => $about_id], ['%d']);
}

/**
 * Forget who made a report, keeping the report.
 *
 * For when the reporter asks to be erased. What was said about someone else
 * is not the reporter's to withdraw, and the Foundation may still have to act
 * on it, but their account should not stay attached to it.
 */
function davidson_forget_reporter(int $reporter_id): void
{
    global $wpdb;
    $wpdb->update(
        davidson_report_table(),
        ['reporter_id' => null],
        ['reporter_id' => $reporter_id],
        ['%d'],
        ['%d']
    );
}

/**
 * Delete settled reports older than the keep period.
 *
 * A sentence one person wrote about another, kept after it has been dealt
 * with, is a liability rather than a record. What happened stays in the event
 * log, which holds no free text.
 */
function davidson_purge_old_reports(): int
{
    global $wpdb;
    $table = davidson_report_table();

    $cutoff = gmdate('Y-m-d H:i:s', time() - (DAVIDSON_REPORT_KEEP_DAYS * DAY_IN_SECONDS));

    return (int) $wpdb->query(
        $wpdb->prepare(
            "DELETE FROM $table WHERE state <> 'open' AND resolved_at IS NOT NULL AND resolved_at < %s",
            $cutoff
        )
    );
}

add_action('davidson_purge_reports', 'davidson_purge_old_reports');
