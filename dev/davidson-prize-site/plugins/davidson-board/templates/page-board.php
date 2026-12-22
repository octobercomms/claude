<?php
/**
 * The board's own page template.
 *
 * The theme's page template is a two-column layout: a sticky heading on the
 * left, prose on the right. That is right for a policy page and wrong for a
 * directory, which was being squeezed into half the width with the type still
 * set for a prose column.
 *
 * Here the heading keeps the design's left-hand placement and the board runs
 * the full width underneath it.
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

get_header();

while (have_posts()) :
    the_post();
    ?>
    <section class="columns columns--right wrapper margin-top margin-bottom">
        <div class="reveal">
            <h1 class="txt-large txt-uppercase heading-margin-bottom"><?php the_title(); ?></h1>
        </div>
        <div class="txt-medium body-copy reveal">
            <?php
            // The intro prose, which is everything the editor wrote above the
            // shortcode. The board itself is rendered below, full width.
            echo davidson_content_before_board();
            ?>
        </div>
    </section>

    <section class="wrapper large-margin-bottom reveal board-wrap">
        <?php echo davidson_content_board(); ?>
    </section>
    <?php
endwhile;

get_footer();
