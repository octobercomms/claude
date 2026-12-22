<?php
/**
 * Choosing the template, and splitting the page in two.
 *
 * The board page is written as ordinary prose with a shortcode in it. The
 * prose belongs in the design's narrow column and the board does not, so the
 * content is rendered in two pieces: everything before the shortcode, and the
 * shortcode itself.
 *
 * Doing it this way rather than with two pages means the Foundation still
 * edits one page and still sees the shortcode where they put it.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

/** Which board shortcode, if any, this page carries. */
function davidson_page_shortcode(): string
{
    $post = get_post();
    if (!$post) {
        return '';
    }
    foreach (['davidson_board', 'davidson_teams'] as $tag) {
        if (has_shortcode((string) $post->post_content, $tag)) {
            return $tag;
        }
    }
    return '';
}

/** The content above the shortcode, rendered as the theme renders prose. */
function davidson_content_before_board(): string
{
    $post = get_post();
    $tag = davidson_page_shortcode();
    if (!$post || $tag === '') {
        return apply_filters('the_content', (string) ($post->post_content ?? ''));
    }

    $at = strpos((string) $post->post_content, '[' . $tag);
    $before = $at === false ? '' : substr((string) $post->post_content, 0, $at);

    return apply_filters('the_content', $before);
}

/** The shortcode's own output. */
function davidson_content_board(): string
{
    $tag = davidson_page_shortcode();
    return $tag === '' ? '' : do_shortcode('[' . $tag . ']');
}

/**
 * Use the board template for a page that holds the board.
 *
 * Chosen by what the page contains rather than by its id, so a second board
 * page, or one the Foundation makes themselves, gets the same layout without
 * anyone having to register it.
 *
 * A template of the same name in the theme wins, so the Foundation's own
 * developer can override this without touching the plugin.
 */
function davidson_board_template(string $template): string
{
    if (!is_page() || davidson_page_shortcode() === '') {
        return $template;
    }

    $theme = locate_template(['page-board.php']);
    if ($theme !== '') {
        return $theme;
    }

    $own = DAVIDSON_BOARD_DIR . 'templates/page-board.php';
    return is_readable($own) ? $own : $template;
}
add_filter('template_include', 'davidson_board_template');

/**
 * Mark board pages so their heading can be sized for a long title.
 *
 * "COLLABORATORS" is thirteen characters, and the design's heading is 12.5vw
 * on a phone, which is wider than the column. An overflowing heading does not
 * only clip: it widens the layout viewport, so every other element on the
 * page is pushed sideways.
 *
 * The heading is reduced on these pages alone rather than in the theme,
 * because every other page's title is short and the design should not change
 * for all of them to suit this one.
 */
add_filter('body_class', static function (array $classes): array {
    if (is_page() && davidson_page_shortcode() !== '') {
        $classes[] = 'page-board';
    }
    return $classes;
});
