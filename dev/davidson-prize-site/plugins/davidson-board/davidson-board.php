<?php
/**
 * Plugin Name: Davidson Collaborators Board
 * Description: The collaborators board, built on WordPress accounts. People are users, teams are posts, and the session, the unique email, the roles and the GDPR export and erase come from WordPress rather than being written again.
 * Version: 0.1.0
 * Requires PHP: 8.1
 * Author: October
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

define('DAVIDSON_BOARD_DIR', plugin_dir_path(__FILE__));
define('DAVIDSON_BOARD_URL', plugin_dir_url(__FILE__));

require_once DAVIDSON_BOARD_DIR . 'includes/fields.php';
require_once DAVIDSON_BOARD_DIR . 'includes/roles.php';
require_once DAVIDSON_BOARD_DIR . 'includes/log.php';
require_once DAVIDSON_BOARD_DIR . 'includes/reports.php';
require_once DAVIDSON_BOARD_DIR . 'includes/mail.php';
require_once DAVIDSON_BOARD_DIR . 'includes/profile.php';
require_once DAVIDSON_BOARD_DIR . 'includes/auth.php';
require_once DAVIDSON_BOARD_DIR . 'includes/teams.php';
require_once DAVIDSON_BOARD_DIR . 'includes/privacy.php';
require_once DAVIDSON_BOARD_DIR . 'includes/forms.php';
require_once DAVIDSON_BOARD_DIR . 'includes/actions.php';
require_once DAVIDSON_BOARD_DIR . 'includes/pages.php';
require_once DAVIDSON_BOARD_DIR . 'includes/pages-teams.php';
require_once DAVIDSON_BOARD_DIR . 'includes/setup.php';
require_once DAVIDSON_BOARD_DIR . 'includes/template.php';
require_once DAVIDSON_BOARD_DIR . 'includes/cycles.php';
require_once DAVIDSON_BOARD_DIR . 'includes/moderate.php';

add_action('init', 'davidson_register_team_type');

register_activation_hook(__FILE__, static function (): void {
    davidson_register_role();
    davidson_register_team_type();
    davidson_create_log_table();
    davidson_create_report_table();
    davidson_create_pages();

    // A settled report is deleted after a year. Scheduled on activation so
    // that an install which is never opened still forgets.
    if (!wp_next_scheduled('davidson_purge_reports')) {
        wp_schedule_event(time() + DAY_IN_SECONDS, 'daily', 'davidson_purge_reports');
    }

    flush_rewrite_rules();
});

register_deactivation_hook(__FILE__, static function (): void {
    wp_clear_scheduled_hook('davidson_purge_reports');
    flush_rewrite_rules();
});

add_action('wp_enqueue_scripts', static function (): void {
    // Declared after the theme's stylesheets, not merely later in the file:
    // a plugin's enqueue hook runs before the theme's, so without the
    // dependency the board's rules were printed first and the theme's prose
    // sizes won every shared class. The handles are registered by the time
    // this prints; if the theme is swapped for one without them, WordPress
    // drops the missing dependency and still prints the board's styles.
    $after = array_values(array_filter(
        ['davidson-site', 'davidson-additions'],
        static fn (string $handle): bool => wp_style_is($handle, 'registered')
    ));

    wp_enqueue_style(
        'davidson-board',
        DAVIDSON_BOARD_URL . 'assets/board.css',
        $after,
        (string) filemtime(DAVIDSON_BOARD_DIR . 'assets/board.css')
    );
}, 20);
