<?php
/**
 * A standard page.
 */

declare(strict_types=1);

get_header();

while (have_posts()) :
    the_post();
    ?>
    <section class="columns columns--right wrapper margin-bottom margin-top">
        <div class="is-sticky reveal">
            <h1 class="txt-large txt-uppercase heading-margin-bottom"><?php the_title(); ?></h1>
        </div>
        <div class="txt-medium large-margin-bottom body-copy reveal">
            <?php the_content(); ?>
        </div>
    </section>
<?php
endwhile;

get_footer();
