<?php
/**
 * The collaborator role.
 *
 * Its own role rather than subscriber, so a board member cannot be mistaken
 * for a CMS user and a capability check can tell them apart. It carries one
 * capability of its own and none of WordPress's: no read of the admin, no
 * posting, nothing but being a member of the board.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

const DAVIDSON_ROLE = 'collaborator';
const DAVIDSON_ROLE_CAPS = [
    'davidson_board_member' => true,
];

function davidson_register_role(): void
{
    remove_role(DAVIDSON_ROLE);
    add_role(DAVIDSON_ROLE, 'Collaborator', DAVIDSON_ROLE_CAPS);

    // Moderating the board is an administrator's job, and giving them the
    // capability explicitly means the check is the same one everywhere
    // rather than a scattering of current_user_can('manage_options').
    $admin = get_role('administrator');
    if ($admin) {
        $admin->add_cap('davidson_moderate_board');
        $admin->add_cap('davidson_board_member');
    }
}

function davidson_is_collaborator(?int $user_id = null): bool
{
    $user_id = $user_id ?: get_current_user_id();
    return $user_id > 0 && user_can($user_id, 'davidson_board_member');
}

function davidson_can_moderate(?int $user_id = null): bool
{
    $user_id = $user_id ?: get_current_user_id();
    return $user_id > 0 && user_can($user_id, 'davidson_moderate_board');
}

/**
 * Keep board members out of the admin and off the toolbar.
 *
 * A collaborator has no capability that the admin exposes, so this is not the
 * access control; it is so that signing in does not drop someone into a
 * dashboard they have no use for.
 */
function davidson_block_admin_access(): void
{
    if (wp_doing_ajax() || !is_user_logged_in()) {
        return;
    }
    if (davidson_is_collaborator() && !davidson_can_moderate()) {
        wp_safe_redirect(davidson_board_url('card'));
        exit;
    }
}
add_action('admin_init', 'davidson_block_admin_access');

add_filter('show_admin_bar', static function (bool $show): bool {
    return davidson_can_moderate() ? $show : false;
});

/** A board page's URL, by its role rather than its slug. */
function davidson_board_url(string $page = ''): string
{
    $pages = (array) get_option('davidson_board_pages', []);
    if ($page !== '' && !empty($pages[$page])) {
        return (string) get_permalink((int) $pages[$page]);
    }
    return home_url('/collaborators/');
}
