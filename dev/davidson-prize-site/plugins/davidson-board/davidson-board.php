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
require_once DAVIDSON_BOARD_DIR . 'includes/mail.php';
require_once DAVIDSON_BOARD_DIR . 'includes/profile.php';
require_once DAVIDSON_BOARD_DIR . 'includes/auth.php';
require_once DAVIDSON_BOARD_DIR . 'includes/teams.php';
require_once DAVIDSON_BOARD_DIR . 'includes/privacy.php';

add_action('init', 'davidson_register_team_type');

register_activation_hook(__FILE__, static function (): void {
    davidson_register_role();
    davidson_register_team_type();
    davidson_create_log_table();
    flush_rewrite_rules();
});

register_deactivation_hook(__FILE__, 'flush_rewrite_rules');
