<?php
/**
 * Plugin Name: Davidson Core
 * Description: Content model for The Davidson Prize: prize years, projects, judges and partners. Lives in a plugin rather than the theme so the content survives a change of theme.
 * Version: 0.1.0
 * Requires PHP: 8.1
 * Text Domain: davidson
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

define('DAVIDSON_CORE_VERSION', '0.1.0');
define('DAVIDSON_CORE_DIR', plugin_dir_path(__FILE__));

require_once DAVIDSON_CORE_DIR . 'includes/post-types.php';
require_once DAVIDSON_CORE_DIR . 'includes/taxonomies.php';
require_once DAVIDSON_CORE_DIR . 'includes/fields.php';
require_once DAVIDSON_CORE_DIR . 'includes/images.php';

/**
 * Flush rewrite rules once on activation, so /awards/2026/playdeck resolves
 * without anyone having to visit the permalinks screen.
 */
register_activation_hook(__FILE__, static function (): void {
    davidson_register_post_types();
    davidson_register_taxonomies();
    davidson_seed_award_terms();
    davidson_project_rewrites();
    flush_rewrite_rules();
});

register_deactivation_hook(__FILE__, 'flush_rewrite_rules');
