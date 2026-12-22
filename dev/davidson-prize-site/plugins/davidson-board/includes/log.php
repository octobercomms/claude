<?php
/**
 * The audit log.
 *
 * A table of its own rather than a post type: these rows are append-only,
 * there are many of them, none is ever edited or shown in a loop, and keeping
 * them out of wp_posts means the board's own queries are not walking past
 * them.
 *
 * What it is for is answering, months later, when a card was held, who
 * confirmed a membership, and when someone asked to be removed. That is a
 * GDPR accountability record, so it stores what happened and to whom, never
 * what was said: an introduction's text is not in here.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

function davidson_log_table(): string
{
    global $wpdb;
    return $wpdb->prefix . 'davidson_events';
}

function davidson_create_log_table(): void
{
    global $wpdb;
    require_once ABSPATH . 'wp-admin/includes/upgrade.php';

    $table = davidson_log_table();
    $charset = $wpdb->get_charset_collate();

    dbDelta("CREATE TABLE $table (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        event varchar(40) NOT NULL,
        subject_id bigint(20) unsigned DEFAULT NULL,
        actor_id bigint(20) unsigned DEFAULT NULL,
        detail varchar(255) NOT NULL DEFAULT '',
        created_at datetime NOT NULL,
        PRIMARY KEY  (id),
        KEY event (event),
        KEY subject_id (subject_id),
        KEY created_at (created_at)
    ) $charset;");
}

/**
 * Record something that happened.
 *
 * Never given free text from a member. detail is for the board's own short
 * labels, such as which field a moderator changed.
 */
function davidson_log(string $event, ?int $subject_id = null, string $detail = ''): void
{
    global $wpdb;

    $wpdb->insert(
        davidson_log_table(),
        [
            'event'      => davidson_clean($event, 40),
            'subject_id' => $subject_id ?: null,
            'actor_id'   => get_current_user_id() ?: null,
            'detail'     => davidson_clean($detail, 255),
            'created_at' => current_time('mysql', true),
        ],
        ['%s', '%d', '%d', '%s', '%s']
    );
}

/** The log for one person, newest first. */
function davidson_log_for(int $subject_id, int $limit = 50): array
{
    global $wpdb;
    $table = davidson_log_table();

    return (array) $wpdb->get_results(
        $wpdb->prepare(
            "SELECT event, actor_id, detail, created_at FROM $table
             WHERE subject_id = %d ORDER BY id DESC LIMIT %d",
            $subject_id,
            $limit
        ),
        ARRAY_A
    );
}
